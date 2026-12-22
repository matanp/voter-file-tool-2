"use client";

import { IneligibilityReason } from "@prisma/client";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { fieldErrorsSchema } from "@voter-file-tool/shared-validators";
import { Alert, AlertDescription } from "~/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { useToast } from "~/components/ui/use-toast";
import { useApiQuery } from "~/hooks/useApiQuery";
import { EXIT_REPORT_INSTRUCTIONS_MAX } from "~/lib/validations/governanceConfig";
import {
  ApiError,
  fetchApi,
  readableErrorMessage,
} from "~/lib/apiError";

const governanceConfigApiPayloadSchema = z.object({
  requiredPartyCode: z.string(),
  maxSeatsPerLted: z.number(),
  requireAssemblyDistrictMatch: z.boolean(),
  nonOverridableIneligibilityReasons: z.array(z.nativeEnum(IneligibilityReason)),
  /** Shown to Leaders before they report a resignation or removal. */
  exitReportInstructions: z.string().nullable(),
  updatedAt: z.string(),
});
type GovernanceConfigApiPayload = z.infer<typeof governanceConfigApiPayloadSchema>;

/** The GET and successful PATCH body. */
const governanceConfigResponseSchema = z.object({
  config: governanceConfigApiPayloadSchema,
  partyOptions: z.array(z.string()),
  guardrails: z.object({
    minMaxSeatsPerLted: z.number(),
    maxMaxSeatsPerLted: z.number(),
  }),
});
type GovernanceConfigResponse = z.infer<typeof governanceConfigResponseSchema>;

/** For the GET: an unreadable body shows the load error (with Retry), not raw zod output. */
function parseConfigResponse(raw: unknown): GovernanceConfigResponse {
  const parsed = governanceConfigResponseSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Could not read the governance settings");
  return parsed.data;
}

/**
 * A failed save. Only `error` and a 422's `fieldErrors` are read, so extra
 * keys (a 409's `conflict`) are fine; this is why the strict shared
 * `validationErrorResponseSchema` isn't used. Malformed parts are dropped.
 */
const saveFailureSchema = z.object({
  error: z.string().optional().catch(undefined),
  fieldErrors: fieldErrorsSchema.optional().catch(undefined),
});

type GovernanceConfigUpdatePayload = Omit<GovernanceConfigApiPayload, "updatedAt">;

type ConfigFieldErrors = Partial<Record<keyof GovernanceConfigUpdatePayload, string[]>>;

const INELIGIBILITY_REASON_LABELS: Record<IneligibilityReason, string> = {
  NOT_REGISTERED: "Not registered",
  PARTY_MISMATCH: "Party mismatch",
  ASSEMBLY_DISTRICT_MISMATCH: "Assembly district mismatch",
  CAPACITY: "Capacity reached",
  ALREADY_IN_ANOTHER_COMMITTEE: "Already in another committee",
};

function normalizeReasons(reasons: IneligibilityReason[]): IneligibilityReason[] {
  return [...reasons].sort();
}

function sameReasons(
  left: IneligibilityReason[],
  right: IneligibilityReason[],
): boolean {
  const a = normalizeReasons(left);
  const b = normalizeReasons(right);
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function buildDiff(
  original: GovernanceConfigApiPayload,
  draft: GovernanceConfigUpdatePayload,
): string[] {
  const diff: string[] = [];

  if (original.requiredPartyCode !== draft.requiredPartyCode) {
    diff.push(
      `Required party: ${original.requiredPartyCode} -> ${draft.requiredPartyCode}`,
    );
  }
  if (original.maxSeatsPerLted !== draft.maxSeatsPerLted) {
    diff.push(
      `Max seats per LTED: ${String(original.maxSeatsPerLted)} -> ${String(draft.maxSeatsPerLted)}`,
    );
  }
  if (
    original.requireAssemblyDistrictMatch !==
    draft.requireAssemblyDistrictMatch
  ) {
    diff.push(
      `Assembly district match check: ${original.requireAssemblyDistrictMatch ? "Enabled" : "Disabled"} -> ${draft.requireAssemblyDistrictMatch ? "Enabled" : "Disabled"}`,
    );
  }
  if (
    !sameReasons(
      original.nonOverridableIneligibilityReasons,
      draft.nonOverridableIneligibilityReasons,
    )
  ) {
    const before = normalizeReasons(
      original.nonOverridableIneligibilityReasons,
    ).join(", ");
    const after = normalizeReasons(
      draft.nonOverridableIneligibilityReasons,
    ).join(", ");
    diff.push(
      `Non-overridable reasons: ${before || "(none)"} -> ${after || "(none)"}`,
    );
  }

  const instructionsBefore = (original.exitReportInstructions ?? "").trim();
  const instructionsAfter = (draft.exitReportInstructions ?? "").trim();
  if (instructionsBefore !== instructionsAfter) {
    diff.push(
      instructionsAfter
        ? "Exit report instructions: updated"
        : "Exit report instructions: cleared",
    );
  }

  return diff;
}

function PendingDiffList({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-left text-sm">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function draftFrom(config: GovernanceConfigApiPayload): GovernanceConfigUpdatePayload {
  return {
    requiredPartyCode: config.requiredPartyCode,
    maxSeatsPerLted: config.maxSeatsPerLted,
    requireAssemblyDistrictMatch: config.requireAssemblyDistrictMatch,
    nonOverridableIneligibilityReasons: [
      ...config.nonOverridableIneligibilityReasons,
    ],
    exitReportInstructions: config.exitReportInstructions ?? "",
  };
}

export function GovernanceConfigClient() {
  const { toast } = useToast();
  const [draft, setDraft] = useState<GovernanceConfigUpdatePayload | null>(null);
  const [original, setOriginal] = useState<GovernanceConfigApiPayload | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ConfigFieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);

  const query = useApiQuery<GovernanceConfigResponse>("/api/admin/governance-config", {
    parseResponse: parseConfigResponse,
  });

  useEffect(() => {
    if (!query.data) return;
    setOriginal(query.data.config);
    setDraft(draftFrom(query.data.config));
    setFieldErrors({});
    setSaveError(null);
    setShowConfirm(false);
  }, [query.data]);

  const pendingDiff = useMemo(() => {
    if (!original || !draft) return [];
    return buildDiff(original, draft);
  }, [draft, original]);

  const updateReason = (reason: IneligibilityReason, checked: boolean) => {
    if (!draft) return;
    if (checked) {
      const next = new Set(draft.nonOverridableIneligibilityReasons);
      next.add(reason);
      setDraft({
        ...draft,
        nonOverridableIneligibilityReasons: [...next],
      });
      return;
    }
    setDraft({
      ...draft,
      nonOverridableIneligibilityReasons:
        draft.nonOverridableIneligibilityReasons.filter((value) => value !== reason),
    });
  };

  const onSubmit = async () => {
    if (!draft) return;
    setSaving(true);
    setFieldErrors({});
    setSaveError(null);

    try {
      const response = await fetchApi("/api/admin/governance-config", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(draft),
      });
      const body: unknown = await response.json();

      if (!response.ok) {
        const failure = saveFailureSchema.safeParse(body);
        const { error, fieldErrors: serverFieldErrors } = failure.success ? failure.data : {};
        if (response.status === 422) {
          setFieldErrors(serverFieldErrors ?? {});
          setSaveError(
            Object.keys(serverFieldErrors ?? {}).length > 0
              ? "Nothing was saved. Fix the fields marked above, then save again."
              : "Nothing was saved. Check the settings, then save again.",
          );
          return;
        }
        throw new ApiError(response.status, error ?? "Save failed", { error });
      }

      setShowConfirm(false);
      // The save has already happened, so an unreadable body is not a failure:
      // say so and reload the settings rather than reporting "Save failed".
      // The form is dropped until the reload lands, so the pre-save values
      // can't show as pending or be sent again; if the reload can't be read
      // either, only the load error (with Retry) shows.
      const success = governanceConfigResponseSchema.safeParse(body);
      if (!success.success) {
        setOriginal(null);
        setDraft(null);
        toast({
          title: "Governance config saved",
          description: "Reloading the current settings.",
          variant: "success",
        });
        void query.refetch().catch(() => undefined);
        return;
      }
      setOriginal(success.data.config);
      setDraft(draftFrom(success.data.config));
      toast({ title: "Governance config saved", variant: "success" });
    } catch (error) {
      const message = readableErrorMessage(error);
      setSaveError(message);
      toast({
        title: "Couldn't save the governance config",
        description: message,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Committee Governance Rules</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {query.error && (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{query.error}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
                disabled={query.loading}
              >
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {!draft || !query.data ? (
          <p className="text-sm text-muted-foreground">
            {query.loading ? "Loading governance config..." : "No governance config found."}
          </p>
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="requiredPartyCode">Required party code</Label>
              <select
                id="requiredPartyCode"
                className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={draft.requiredPartyCode}
                onChange={(event) => {
                  setDraft({
                    ...draft,
                    requiredPartyCode: event.target.value,
                  });
                }}
              >
                {query.data.partyOptions.map((partyCode) => (
                  <option key={partyCode} value={partyCode}>
                    {partyCode}
                  </option>
                ))}
              </select>
              {fieldErrors.requiredPartyCode?.map((message) => (
                <p
                  key={message}
                  className="text-sm text-destructive"
                  role="alert"
                >
                  {message}
                </p>
              ))}
            </div>

            <div className="space-y-2">
              <Label htmlFor="maxSeatsPerLted">
                Max seats per LTED ({String(query.data.guardrails.minMaxSeatsPerLted)}-
                {String(query.data.guardrails.maxMaxSeatsPerLted)})
              </Label>
              <Input
                id="maxSeatsPerLted"
                type="number"
                min={query.data.guardrails.minMaxSeatsPerLted}
                max={query.data.guardrails.maxMaxSeatsPerLted}
                value={draft.maxSeatsPerLted}
                onChange={(event) => {
                  setDraft({
                    ...draft,
                    maxSeatsPerLted: Number(event.target.value),
                  });
                }}
              />
              {fieldErrors.maxSeatsPerLted?.map((message) => (
                <p
                  key={message}
                  className="text-sm text-destructive"
                  role="alert"
                >
                  {message}
                </p>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  id="requireAssemblyDistrictMatch"
                  type="checkbox"
                  className="h-4 w-4"
                  checked={draft.requireAssemblyDistrictMatch}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      requireAssemblyDistrictMatch: event.target.checked,
                    })
                  }
                />
                <Label htmlFor="requireAssemblyDistrictMatch">
                  Require Assembly District match
                </Label>
              </div>
              {fieldErrors.requireAssemblyDistrictMatch?.map((message) => (
                <p
                  key={message}
                  className="text-sm text-destructive"
                  role="alert"
                >
                  {message}
                </p>
              ))}
            </div>

            <div className="space-y-2">
              <Label>Non-overridable ineligibility reasons</Label>
              <div className="space-y-2">
                {Object.entries(INELIGIBILITY_REASON_LABELS).map(
                  ([reason, label]) => (
                    <div key={reason} className="flex items-center gap-2">
                      <input
                        id={`reason-${reason}`}
                        type="checkbox"
                        className="h-4 w-4"
                        checked={draft.nonOverridableIneligibilityReasons.includes(
                          reason as IneligibilityReason,
                        )}
                        onChange={(event) =>
                          updateReason(
                            reason as IneligibilityReason,
                            event.target.checked,
                          )
                        }
                      />
                      <Label htmlFor={`reason-${reason}`}>{label}</Label>
                    </div>
                  ),
                )}
              </div>
              {fieldErrors.nonOverridableIneligibilityReasons?.map((message) => (
                <p
                  key={message}
                  className="text-sm text-destructive"
                  role="alert"
                >
                  {message}
                </p>
              ))}
            </div>

            <div className="space-y-2">
              <Label htmlFor="exitReportInstructions">
                Exit report instructions for Leaders
              </Label>
              <p id="exitReportInstructions-hint" className="text-sm text-muted-foreground">
                Shown before a Leader reports a resignation or removal, e.g. where
                to send the resignation letter. Plain text; email addresses and
                links become clickable. Leave blank to show nothing.
              </p>
              <Textarea
                id="exitReportInstructions"
                aria-describedby="exitReportInstructions-hint"
                rows={4}
                maxLength={EXIT_REPORT_INSTRUCTIONS_MAX}
                value={draft.exitReportInstructions ?? ""}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    exitReportInstructions: event.target.value,
                  })
                }
              />
              {fieldErrors.exitReportInstructions?.map((message) => (
                <p
                  key={message}
                  className="text-sm text-destructive"
                  role="alert"
                >
                  {message}
                </p>
              ))}
            </div>

            {saveError && (
              <Alert variant="destructive">
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-3 border rounded-md p-4">
              <h3 className="text-sm font-semibold">Pending changes</h3>
              {pendingDiff.length === 0 ? (
                <p className="text-sm text-muted-foreground">No pending changes.</p>
              ) : (
                <PendingDiffList items={pendingDiff} />
              )}

              <div className="flex gap-2">
                <Button
                  onClick={() => setShowConfirm(true)}
                  disabled={pendingDiff.length === 0 || saving}
                >
                  Save changes
                </Button>
              </div>
            </div>

            <AlertDialog open={showConfirm} onOpenChange={setShowConfirm}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    Confirm governance changes
                  </AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="space-y-3">
                      <p>
                        These changes take effect immediately for eligibility
                        and capacity checks.
                      </p>
                      <PendingDiffList items={pendingDiff} />
                    </div>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={saving}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => void onSubmit()}
                    disabled={saving}
                  >
                    {saving ? "Saving..." : "Confirm save"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </CardContent>
    </Card>
  );
}
