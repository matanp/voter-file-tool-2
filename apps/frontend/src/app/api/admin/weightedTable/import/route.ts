/**
 * POST /api/admin/weightedTable/import
 * SRS 1.4 — Import LTED weights from MCDC Weighted Table Excel.
 * Per SRS_LTED_WEIGHT_SOURCE: resolve full committee key and avoid ambiguous LD/ED-only updates.
 */

import { committeeLabelParts } from "@voter-file-tool/shared-validators";
import prisma from "~/lib/prisma";
import { NextResponse } from "next/server";
import { PrivilegeLevel } from "@prisma/client";
import { withPrivilege } from "~/app/api/lib/withPrivilege";
import { logAuditEventOrThrow } from "~/lib/auditLog";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import {
  normalizeDigits,
  normalizeTownCode,
  parseDistrictValue,
  parseLegDistrict,
} from "~/lib/lted/digitParsing";
import { lookupCityTown } from "~/lib/lted/monroeTownCodes";
import {
  parseWeightCell,
  SKIPPED_ROWS_LISTED,
  WEIGHT_SKIP_REASONS,
  type SkippedRow,
  type WeightedTableImportResponse,
  type WeightSkipReason,
} from "~/lib/lted/weightedTableImport";
import {
  getRowValue,
  isUploadFile,
  parseXlsxTableUpload,
  parseXlsxUpload,
} from "~/lib/lted/xlsxUpload";
import type { NextRequest } from "next/server";
import type { PrivilegedSession } from "~/app/api/lib/withPrivilege";

export const maxDuration = 60;

// Prisma's 5 s interactive-transaction default is tight for a county-wide write
// against a hosted database.
const IMPORT_TRANSACTION_TIMEOUT_MS = 30_000;

/** Postgres's integer limit. A longer district would fail the whole import's queries. */
const MAX_DISTRICT = 2_147_483_647;

type ParsedLted = {
  ltedKey: string;
  legDistrict: number;
  electionDistrict: number;
};

type WeightedRow = ParsedLted & {
  source: SkippedRow;
  weightCell: unknown;
};

/** A committee whose stored weight differs from the file's. Weights are numeric text. */
type WeightChange = {
  id: number;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  oldWeight: string | null;
  newWeight: string;
};

type MatrixMatch = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

/** Parse an LTED key into leg district and election district components. */
function parseLted(value: unknown): ParsedLted | null {
  const ltedKey = normalizeDigits(value);
  if (!ltedKey) return null;

  // Split before leading zeros go: "000007" is ward 000, ED 7. A number cell has already lost
  // them, so 7 is that same ED; short text such as "007" doesn't say which ward it means.
  const text =
    typeof value === "number"
      ? String(value).padStart(6, "0")
      : String(value).trim();
  const [, ward, district] = /^(\d+)(\d{3})(?:\.0+)?$/.exec(text) ?? [];
  const legDistrict = parseLegDistrict(ward);
  const electionDistrict = parseDistrictValue(district);
  if (legDistrict === null || electionDistrict === null) return null;
  if (legDistrict > MAX_DISTRICT) return null;
  return { ltedKey, legDistrict, electionDistrict };
}

function committeeKey(
  cityTown: string,
  legDistrict: number,
  electionDistrict: number,
): string {
  return `${cityTown.trim().toUpperCase()}|${legDistrict}|${electionDistrict}`;
}

function districtKey(legDistrict: number, electionDistrict: number): string {
  return `${legDistrict}|${electionDistrict}`;
}

async function importHandler(req: NextRequest, session: PrivilegedSession) {
  const formData = await req.formData();
  const file = formData.get("weightedTable");
  // TODO: The `ltedMatrix` param is never sent by the single-file XlsxUploadCard
  // UI, so the matrix-disambiguation branch below is currently dead from the
  // normal import path. Split this into two routes: a normal weighted-table
  // import (weightedTable only) and a separate bulk import that also accepts
  // ltedMatrix — and move this param out of the normal route.
  const matrixFile = formData.get("ltedMatrix");

  if (!isUploadFile(file)) {
    return NextResponse.json(
      { error: "Weighted Table Excel file is required" },
      { status: 400 },
    );
  }

  const parsed = await parseXlsxTableUpload(file, {
    sheetPreference: "first",
    columns: {
      lted: ["LTED", "Lted", "lted"],
      weight: ["Weighted Vote", "Weight", "weight"],
    },
  });
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { rows } = parsed;
  const activeTermId = await getActiveTermId();

  const weightedRows: WeightedRow[] = [];
  const skipped: Record<WeightSkipReason, SkippedRow[]> = {
    blankWeight: [],
    unreadableWeight: [],
    unreadableLted: [],
    ambiguous: [],
    repeated: [],
    noCommittee: [],
  };

  for (const { rowNumber, cells } of rows) {
    const source = { row: rowNumber, lted: String(cells.lted ?? "").trim() };
    const parsedLted = parseLted(cells.lted);
    if (!parsedLted) {
      skipped.unreadableLted.push(source);
      continue;
    }
    weightedRows.push({ ...parsedLted, source, weightCell: cells.weight });
  }

  const matrixMatchesByLted = new Map<string, MatrixMatch>();
  const ambiguousMatrixLted = new Set<string>();

  if (isUploadFile(matrixFile)) {
    const matrixParsed = await parseXlsxUpload(matrixFile, {
      sheetPreference: "preferNewLtedMatrix",
    });

    if (matrixParsed.ok) {
      for (const matrixRow of matrixParsed.rows) {
        const parsedFromLted = parseLted(
          getRowValue(matrixRow, "LTED", "Lted", "lted"),
        );
        if (!parsedFromLted) continue;

        const townCode = normalizeTownCode(
          getRowValue(matrixRow, "town", "Town"),
        );
        if (!townCode) continue;

        const legDistrict =
          parseLegDistrict(getRowValue(matrixRow, "ward", "Ward")) ??
          parsedFromLted.legDistrict;
        const electionDistrict =
          parseDistrictValue(getRowValue(matrixRow, "district", "District")) ??
          parsedFromLted.electionDistrict;

        const cityTown = lookupCityTown(townCode, "fallback");
        if (!cityTown) continue;

        const match: MatrixMatch = {
          cityTown,
          legDistrict,
          electionDistrict,
        };

        const existing = matrixMatchesByLted.get(parsedFromLted.ltedKey);
        if (
          existing &&
          (existing.cityTown !== match.cityTown ||
            existing.legDistrict !== match.legDistrict ||
            existing.electionDistrict !== match.electionDistrict)
        ) {
          matrixMatchesByLted.delete(parsedFromLted.ltedKey);
          ambiguousMatrixLted.add(parsedFromLted.ltedKey);
          continue;
        }

        if (!ambiguousMatrixLted.has(parsedFromLted.ltedKey)) {
          matrixMatchesByLted.set(parsedFromLted.ltedKey, match);
        }
      }
    }
  }

  const committees = await prisma.committeeList.findMany({
    where: { termId: activeTermId },
    select: {
      id: true,
      cityTown: true,
      legDistrict: true,
      electionDistrict: true,
    },
  });

  const committeesByFullKey = new Map<string, { id: number }>();
  const committeesByDistrict = new Map<
    string,
    Array<{ id: number; cityTown: string }>
  >();
  for (const committee of committees) {
    committeesByFullKey.set(
      committeeKey(
        committee.cityTown,
        committee.legDistrict,
        committee.electionDistrict,
      ),
      { id: committee.id },
    );

    const key = districtKey(committee.legDistrict, committee.electionDistrict);
    const existing = committeesByDistrict.get(key) ?? [];
    existing.push({ id: committee.id, cityTown: committee.cityTown });
    committeesByDistrict.set(key, existing);
  }

  const uniqueDistricts = Array.from(
    new Set(
      weightedRows.map((row) =>
        districtKey(row.legDistrict, row.electionDistrict),
      ),
    ),
  ).map((key) => {
    const [legDistrict, electionDistrict] = key
      .split("|")
      .map((value) => Number.parseInt(value, 10));
    return { legDistrict, electionDistrict };
  });

  const crosswalkMatches =
    uniqueDistricts.length > 0
      ? await prisma.ltedDistrictCrosswalk.findMany({
          where: {
            OR: uniqueDistricts.map(({ legDistrict, electionDistrict }) => ({
              legDistrict,
              electionDistrict,
            })),
          },
          select: {
            cityTown: true,
            legDistrict: true,
            electionDistrict: true,
          },
        })
      : [];

  const crosswalkCitiesByDistrict = new Map<string, Set<string>>();
  for (const row of crosswalkMatches) {
    const key = districtKey(row.legDistrict, row.electionDistrict);
    const cities = crosswalkCitiesByDistrict.get(key) ?? new Set<string>();
    cities.add(row.cityTown.trim().toUpperCase());
    crosswalkCitiesByDistrict.set(key, cities);
  }

  const uniqueCrosswalkCityByDistrict = new Map<string, string>();
  for (const [key, cities] of crosswalkCitiesByDistrict.entries()) {
    if (cities.size !== 1) continue;
    uniqueCrosswalkCityByDistrict.set(key, Array.from(cities)[0]!);
  }

  const weightsByCommitteeId = new Map<
    number,
    { weight: number; source: SkippedRow }
  >();

  for (const row of weightedRows) {
    if (ambiguousMatrixLted.has(row.ltedKey)) {
      skipped.ambiguous.push(row.source);
      continue;
    }

    const matrixMatch = matrixMatchesByLted.get(row.ltedKey);
    let committeeIdToUpdate: number | null = null;

    if (matrixMatch) {
      const committee = committeesByFullKey.get(
        committeeKey(
          matrixMatch.cityTown,
          matrixMatch.legDistrict,
          matrixMatch.electionDistrict,
        ),
      );
      if (!committee) {
        skipped.noCommittee.push(row.source);
        continue;
      }
      committeeIdToUpdate = committee.id;
    } else {
      const key = districtKey(row.legDistrict, row.electionDistrict);
      const districtCommittees = committeesByDistrict.get(key) ?? [];
      if (districtCommittees.length === 0) {
        skipped.noCommittee.push(row.source);
        continue;
      }

      if (districtCommittees.length === 1) {
        committeeIdToUpdate = districtCommittees[0]!.id;
      } else {
        const mappedCity = uniqueCrosswalkCityByDistrict.get(key);
        if (mappedCity) {
          const candidate = districtCommittees.find(
            (committee) =>
              committee.cityTown.trim().toUpperCase() === mappedCity,
          );
          committeeIdToUpdate = candidate?.id ?? null;
        }

        if (!committeeIdToUpdate) {
          skipped.ambiguous.push(row.source);
          continue;
        }
      }
    }

    if (!committeeIdToUpdate) {
      skipped.noCommittee.push(row.source);
      continue;
    }

    // Checked only once the row has a committee: the county file's subtotal rows have
    // blank weights, and belong with the rows that match no committee.
    const parsedWeight = parseWeightCell(row.weightCell);
    if (!parsedWeight.ok) {
      skipped[parsedWeight.reason].push(row.source);
      continue;
    }

    // A committee matched by more than one row keeps the last row's weight.
    const earlier = weightsByCommitteeId.get(committeeIdToUpdate);
    if (earlier) skipped.repeated.push(earlier.source);
    weightsByCommitteeId.set(committeeIdToUpdate, {
      weight: parsedWeight.weight,
      source: row.source,
    });
  }

  const matched = weightsByCommitteeId.size;
  const ids = Array.from(weightsByCommitteeId.keys());
  const weights = Array.from(weightsByCommitteeId.values(), ({ weight }) =>
    String(weight),
  );

  await prisma.$transaction(
    async (tx) => {
      let changes: WeightChange[] = [];
      let committeesUpdated = 0;
      let seatsUpdated = 0;

      if (matched > 0) {
        // Locks the rows, so a weight edited by hand during the import is either
        // recorded here as the old weight or saved after the import. FOR UPDATE would
        // also block inserts that reference the committee, and so could deadlock with a
        // transaction that updates one of its seats before it adds a row.
        changes = await tx.$queryRaw<WeightChange[]>`
          WITH locked AS (
            SELECT c.id, c."cityTown", c."legDistrict", c."electionDistrict", c."ltedWeight"
            FROM "CommitteeList" AS c
            WHERE c.id = ANY(${ids}::int[])
            ORDER BY c.id
            FOR NO KEY UPDATE
          )
          SELECT
            l.id,
            l."cityTown",
            l."legDistrict",
            l."electionDistrict",
            trim_scale(l."ltedWeight")::text AS "oldWeight",
            r.weight AS "newWeight"
          FROM locked AS l
          JOIN unnest(
            ${ids}::int[],
            ${weights}::text[]
          ) AS r(id, weight) ON r.id = l.id
          WHERE l."ltedWeight" IS DISTINCT FROM r.weight::numeric
          ORDER BY l."legDistrict", l."electionDistrict", l."cityTown"
        `;

        // "Weighted Vote" is the per-seat weight: it is stored as the committee's
        // LTED weight and copied unchanged to every seat, as recomputeSeatWeights does.
        //
        // Two statements for the whole file instead of an update + seat recompute per
        // row, which timed out on full-county files. Prisma has no per-row-values bulk
        // update, so each joins against unnest'd arrays; numerics travel as text so
        // they reach Postgres exactly as parsed. Seats are rewritten for every
        // matched committee, as recomputeSeatWeights would.
        committeesUpdated = await tx.$executeRaw`
          UPDATE "CommitteeList" AS c
          SET "ltedWeight" = r.weight::numeric
          FROM unnest(
            ${ids}::int[],
            ${weights}::text[]
          ) AS r(id, weight)
          WHERE c.id = r.id
        `;
        seatsUpdated = await tx.$executeRaw`
          UPDATE "Seat" AS s
          SET "weight" = r.weight::numeric
          FROM unnest(
            ${ids}::int[],
            ${weights}::text[]
          ) AS r(committee_list_id, weight)
          WHERE s."committeeListId" = r.committee_list_id
        `;
      }

      // Fail-closed: this row is the only record of the weights being replaced, so the
      // import rolls back if it can't be written.
      const weightsIn = (side: "oldWeight" | "newWeight") =>
        changes.map((change) => ({
          committeeListId: change.id,
          committee: committeeLabelParts(change).join(" "),
          ltedWeight: change[side],
        }));
      await logAuditEventOrThrow(tx, {
        actor: { userId: session.user.id, userRole: session.user.privilegeLevel },
        action: "WEIGHTED_TABLE_IMPORTED",
        entity: { type: "CommitteeList", id: `import-${Date.now()}` },
        before: { weights: weightsIn("oldWeight") },
        after: {
          rowsProcessed: rows.length,
          matched,
          committeesUpdated,
          committeesChanged: changes.length,
          seatsUpdated,
          skipped: Object.fromEntries(
            WEIGHT_SKIP_REASONS.map((reason) => [reason, skipped[reason].length]),
          ),
          weights: weightsIn("newWeight"),
        },
        metadata: {
          importType: "weightedTable",
          termId: activeTermId,
          usedLtedMatrix: isUploadFile(matrixFile),
        },
      });
    },
    { timeout: IMPORT_TRANSACTION_TIMEOUT_MS },
  );

  const body: WeightedTableImportResponse = {
    success: true,
    matched,
    skipped: WEIGHT_SKIP_REASONS.filter(
      (reason) => skipped[reason].length > 0,
    ).map((reason) => ({
      reason,
      count: skipped[reason].length,
      rows: skipped[reason].slice(0, SKIPPED_ROWS_LISTED),
    })),
  };
  return NextResponse.json(body, { status: 200 });
}

export const POST = withPrivilege(PrivilegeLevel.Admin, importHandler);
