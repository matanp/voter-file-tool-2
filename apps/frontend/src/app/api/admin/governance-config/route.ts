import { AuditAction, PrivilegeLevel } from "@prisma/client";
import { type NextRequest, NextResponse } from "next/server";
import { type FieldErrors } from "@voter-file-tool/shared-validators";
import { findActiveTerm } from "~/app/api/lib/committeeValidation";
import {
  reconcileSeatsForMaxSeatsChange,
  SeatDecreaseConflictError,
  type SeatReconciliationSummary,
} from "~/app/api/lib/seatReconciliation";
import {
  withPrivilege,
  type PrivilegedSession,
} from "~/app/api/lib/withPrivilege";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import prisma from "~/lib/prisma";
import {
  GOVERNANCE_MAX_SEATS_GUARDRAILS,
  governanceConfigUpdateSchema,
  type GovernanceConfigUpdateInput,
} from "~/lib/validations/governanceConfig";
import { errorJson, readJson } from "~/app/api/lib/routeErrors";

const DEFAULT_CONFIG_ID = "mcdc-default";

type GovernanceConfigApiPayload = Omit<
  GovernanceConfigUpdateInput,
  "exitReportInstructions"
> & {
  exitReportInstructions: string | null;
  updatedAt: string;
};

function normalizePartyOptions(parties: readonly string[]): string[] {
  return [
    ...new Set(parties.map((party) => party.trim()).filter(Boolean)),
  ].sort();
}

async function getPartyOptions(): Promise<string[]> {
  const dropdownLists = await prisma.dropdownLists.findFirst({
    orderBy: { id: "asc" },
    select: { party: true },
  });
  return normalizePartyOptions(dropdownLists?.party ?? []);
}

function toApiPayload(config: {
  requiredPartyCode: string;
  maxSeatsPerLted: number;
  requireAssemblyDistrictMatch: boolean;
  nonOverridableIneligibilityReasons: GovernanceConfigUpdateInput["nonOverridableIneligibilityReasons"];
  exitReportInstructions: string | null;
  updatedAt: Date;
}): GovernanceConfigApiPayload {
  return {
    requiredPartyCode: config.requiredPartyCode,
    maxSeatsPerLted: config.maxSeatsPerLted,
    requireAssemblyDistrictMatch: config.requireAssemblyDistrictMatch,
    nonOverridableIneligibilityReasons:
      config.nonOverridableIneligibilityReasons,
    exitReportInstructions: config.exitReportInstructions,
    updatedAt: config.updatedAt.toISOString(),
  };
}

function validationErrorResponse(fieldErrors: FieldErrors): NextResponse {
  return errorJson(422, "Validation failed", { fieldErrors });
}

async function getHandler(_req: NextRequest, _session: PrivilegedSession) {
  const [config, partyOptions] = await Promise.all([
    prisma.committeeGovernanceConfig.findFirst({
      orderBy: { updatedAt: "desc" },
    }),
    getPartyOptions(),
  ]);

  if (!config) {
    return NextResponse.json(
      { error: "CommitteeGovernanceConfig not found — run seed" },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      config: toApiPayload(config),
      partyOptions,
      guardrails: GOVERNANCE_MAX_SEATS_GUARDRAILS,
    },
    { status: 200 },
  );
}

async function patchHandler(req: NextRequest, session: PrivilegedSession) {
  const input = await readJson(req, governanceConfigUpdateSchema);

  const partyOptions = await getPartyOptions();
  const requiredPartyCode = input.requiredPartyCode.trim();

  if (partyOptions.length === 0) {
    return validationErrorResponse({
      requiredPartyCode: [
        "No party codes are available in DropdownLists.party; import dropdown data first",
      ],
    });
  }

  if (!partyOptions.includes(requiredPartyCode)) {
    return validationErrorResponse({
      requiredPartyCode: [
        "requiredPartyCode must match a value from DropdownLists.party",
      ],
    });
  }

  const currentConfigPreview = await prisma.committeeGovernanceConfig.findFirst(
    {
      orderBy: { updatedAt: "desc" },
    },
  );
  const maxSeatsChanged =
    currentConfigPreview != null &&
    currentConfigPreview.maxSeatsPerLted !== input.maxSeatsPerLted;

  let activeTermId: string | null = null;
  if (maxSeatsChanged) {
    const activeTerm = await findActiveTerm();
    if (!activeTerm) {
      return validationErrorResponse({
        maxSeatsPerLted: [
          "Cannot change maxSeatsPerLted without an active committee term",
        ],
      });
    }
    activeTermId = activeTerm.id;
  }

  let savedConfig;
  try {
    savedConfig = await prisma.$transaction(
      async (tx) => {
        const rows = await tx.committeeGovernanceConfig.findMany({
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        });

        const currentConfig = rows[0] ?? null;

        // Defensive cleanup: singleton index should prevent duplicates, but we keep one
        // canonical row enforceable at runtime if legacy data exists.
        if (rows.length > 1 && currentConfig) {
          await tx.committeeGovernanceConfig.deleteMany({
            where: { id: { not: currentConfig.id } },
          });
        }

        const updateData: GovernanceConfigUpdateInput = {
          requiredPartyCode,
          maxSeatsPerLted: input.maxSeatsPerLted,
          requireAssemblyDistrictMatch: input.requireAssemblyDistrictMatch,
          nonOverridableIneligibilityReasons:
            input.nonOverridableIneligibilityReasons,
          ...(input.exitReportInstructions !== undefined
            ? { exitReportInstructions: input.exitReportInstructions }
            : {}),
        };

        const beforePayload = currentConfig
          ? toApiPayload(currentConfig)
          : null;

        let reconciliationSummary: SeatReconciliationSummary | null = null;
        if (maxSeatsChanged && activeTermId != null && currentConfig != null) {
          reconciliationSummary = await reconcileSeatsForMaxSeatsChange(tx, {
            termId: activeTermId,
            oldMaxSeats: currentConfig.maxSeatsPerLted,
            newMaxSeats: input.maxSeatsPerLted,
          });
        }

        const persisted = currentConfig
          ? await tx.committeeGovernanceConfig.update({
              where: { id: currentConfig.id },
              data: updateData,
            })
          : await tx.committeeGovernanceConfig.create({
              data: {
                id: DEFAULT_CONFIG_ID,
                ...updateData,
              },
            });

        const afterPayload = toApiPayload(persisted);
        await logAuditEventOrThrow(tx, {
          actor: {
            userId: session.user.id,
            userRole: session.user.privilegeLevel,
          },
          action: AuditAction.GOVERNANCE_CONFIG_UPDATED,
          entity: { type: "CommitteeGovernanceConfig", id: persisted.id },
          before: beforePayload,
          after: afterPayload,
          metadata: {
            source: "admin_governance_config",
            ...(reconciliationSummary
              ? { reconciliation: reconciliationSummary }
              : {}),
          },
        });

        return persisted;
      },
      maxSeatsChanged ? { timeout: 30_000, maxWait: 10_000 } : undefined,
    );
  } catch (error: unknown) {
    if (error instanceof SeatDecreaseConflictError) {
      return errorJson(409, error.message, { conflict: error.details });
    }
    throw error;
  }

  return NextResponse.json(
    {
      config: toApiPayload(savedConfig),
      partyOptions,
      guardrails: GOVERNANCE_MAX_SEATS_GUARDRAILS,
    },
    { status: 200 },
  );
}

export const GET = withPrivilege(PrivilegeLevel.Admin, getHandler);
export const PATCH = withPrivilege(PrivilegeLevel.Admin, patchHandler);
