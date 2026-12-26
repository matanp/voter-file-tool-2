"use client";

import * as React from "react";
import { useContext, useMemo, useState } from "react";
import { PrivilegeLevel } from "@prisma/client";
import type {
  LeaderAssignment,
  ScopedReportCommitteeList,
} from "~/lib/loadScopedReportFormData";
import { useFieldErrors } from "~/app/committees/workspace/drawer/drawerParts";
import {
  ActionDrawerAlert,
  ActionDrawerBody,
  ActionDrawerFooter,
} from "~/components/ui/action-drawer";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import { hasPrivilegeFor } from "~/lib/utils";
import { GlobalContext } from "~/components/providers/GlobalContext";
import {
  COMMITTEE_ROSTER_INCLUDE_FIELDS,
  SCOPE_REPORT_REGISTRY,
  type GenerateReportData,
  type ScopeReportType,
  type ScopedReportData,
} from "@voter-file-tool/shared-validators";
import {
  SCOPE_REPORT_FORM_MESSAGES,
  defaultScopedReportName,
  last30DaysIsoRange,
} from "./scopeReportFormSpecs";
import { SCOPE_REPORT_UI } from "./scopeReportUiRegistry";
import { formatLeaderAssignmentLabel } from "./leaderAssignmentLabel";
import { useGenerateReport } from "~/hooks/useGenerateReport";
import { readableErrorMessage, RequestTimeoutError } from "~/lib/apiError";

/** Where the drawer was opened from; `legDistrict: null` is the whole town. */
export type ReportScopeDefault = {
  cityTown: string;
  legDistrict: number | null;
};

/** A report job the server accepted. */
export type QueuedReport = {
  reportId: string;
  type: ScopeReportType;
  format: ReportFormat;
};

interface ScopedReportFormProps {
  type: ScopeReportType;
  /** Admin City/Town and LD choices. Not used in the Leader form. */
  committeeLists: ScopedReportCommitteeList[];
  /** The Leader form's only jurisdiction choices. */
  leaderAssignments: LeaderAssignment[];
  userPrivilegeLevel: PrivilegeLevel;
  /**
   * The scope to start on, if it's one of the user's choices. Only a default:
   * the user can change it, and the server checks whatever is submitted.
   */
  initialScope?: ReportScopeDefault | null;
  /** An earlier report's options to start on, in place of every default. */
  initialOptions?: ScopedReportData | null;
  onQueued: (report: QueuedReport) => void;
  /** The form shows the failure itself; this is for when it's gone by then. */
  onFailed?: (message: string) => void;
  onCancel: () => void;
}

const NO_ASSIGNMENT_MESSAGE =
  "You have no assigned committee for the current term, so you can't generate this report.";

type Scope = "jurisdiction" | "countywide";
type ReportFormat = "pdf" | "xlsx";
type VacancyFilter = "all" | "vacantOnly";

/** Committee Roster columns the user can turn on or off (Name is always on). */
type RosterField = "address" | "mailingAddress" | "telephone" | "email";
type RosterFields = Record<RosterField, boolean>;

const ROSTER_FIELD_OPTIONS: { key: RosterField; label: string }[] = [
  { key: "address", label: "Address" },
  { key: "mailingAddress", label: "Mailing Address" },
  { key: "telephone", label: "Phone" },
  { key: "email", label: "Email" },
];

const ROSTER_PDF_CUTOFF_NOTE =
  "Long values may be cut off in the PDF. Choose Excel (XLSX) for complete data.";

/** The roster PDF has always had a Phone column, so Phone defaults on for PDF only. */
function defaultRosterFields(format: ReportFormat): RosterFields {
  return {
    address: true,
    mailingAddress: false,
    telephone: format === "pdf",
    email: false,
  };
}

function getDefaultFormat(type: ScopeReportType): ReportFormat {
  const formatDef = SCOPE_REPORT_REGISTRY[type].format;
  if (formatDef.kind === "fixed") {
    return formatDef.value;
  }
  return formatDef.default;
}

function legDistrictsIn(
  committeeLists: ScopedReportCommitteeList[],
  cityTown: string,
): number[] {
  return Array.from(
    new Set(
      committeeLists
        .filter((c) => c.cityTown === cityTown)
        .map((c) => c.legDistrict),
    ),
  ).sort((a, b) => a - b);
}

/** Whether a town's LDs are worth a choice; elsewhere the town is the scope. */
function picksLegDistrict(cityTown: string, legDistricts: number[]): boolean {
  return cityTown.toUpperCase() === "ROCHESTER" && legDistricts.length > 1;
}

/** The Admin form's starting town and LD, or null to start countywide. */
function adminScopeDefault(
  initialScope: ReportScopeDefault | null | undefined,
  committeeLists: ScopedReportCommitteeList[],
): { cityTown: string; legDistrict: number | undefined } | null {
  if (!initialScope) return null;
  const { cityTown, legDistrict } = initialScope;
  const legDistricts = legDistrictsIn(committeeLists, cityTown);
  if (legDistricts.length === 0) return null;
  return {
    cityTown,
    // Never filter by an LD the form doesn't show.
    legDistrict:
      legDistrict !== null &&
      picksLegDistrict(cityTown, legDistricts) &&
      legDistricts.includes(legDistrict)
        ? legDistrict
        : undefined,
  };
}

/**
 * The Leader's own assignment that covers `initialScope`, else their first in
 * that town, else their first.
 */
function leaderAssignmentDefault(
  initialScope: ReportScopeDefault | null | undefined,
  assignments: LeaderAssignment[],
): number {
  if (!initialScope) return 0;
  const inTown = (a: LeaderAssignment) => a.cityTown === initialScope.cityTown;
  const exact = assignments.findIndex(
    (a) => inTown(a) && a.legDistrict === initialScope.legDistrict,
  );
  if (exact !== -1) return exact;
  const townWide = assignments.findIndex(
    (a) => inTown(a) && a.legDistrict === null,
  );
  if (townWide !== -1) return townWide;
  return Math.max(assignments.findIndex(inTown), 0);
}

/** The scope an earlier report covered, or null if it was countywide. */
function savedScope(options: ScopedReportData): ReportScopeDefault | null {
  return options.scope === "jurisdiction" && options.cityTown
    ? {
        cityTown: options.cityTown,
        legDistrict: options.legDistrict ?? null,
      }
    : null;
}

function savedRosterFields(
  options: Extract<ScopedReportData, { type: "committeeRoster" }>,
): RosterFields {
  const compound = options.xlsxConfig?.includeCompoundFields;
  return {
    address: compound?.address ?? true,
    mailingAddress: compound?.mailingAddress ?? false,
    telephone: options.includeFields.includes("telephone"),
    email: options.includeFields.includes("email"),
  };
}

/** What to tell the user: the server's reason if it gave a readable one. */
function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof RequestTimeoutError) {
    return "The server took too long to answer. The report may still have started, so check Reports before you try again.";
  }
  return readableErrorMessage(error, `${fallback}. Try again in a moment.`);
}

const ERROR_FIELDS = ["name", "cityTown", "dateFrom", "dateTo"] as const;
type ErrorField = (typeof ERROR_FIELDS)[number];

/**
 * The form inside the Generate report drawer, for every scoped report type:
 * a scrolling body and the drawer's footer. It only starts the job; the
 * drawer (`GenerateReportDrawer`) toasts, closes and follows the job.
 */
export function ScopedReportForm({
  type,
  committeeLists,
  leaderAssignments,
  userPrivilegeLevel,
  initialScope: placeScope,
  initialOptions: saved,
  onQueued,
  onFailed,
  onCancel,
}: ScopedReportFormProps) {
  const ui = SCOPE_REPORT_UI[type];
  const messages = SCOPE_REPORT_FORM_MESSAGES[type];
  const formatDef = SCOPE_REPORT_REGISTRY[type].format;

  const { actingPrivilege } = useContext(GlobalContext);

  const effectivePrivilege = actingPrivilege ?? userPrivilegeLevel;
  const isAdmin = hasPrivilegeFor(effectivePrivilege, PrivilegeLevel.Admin);
  const isLeaderOnly = !isAdmin;

  const initialScope = saved ? savedScope(saved) : placeScope;
  const defaultRange =
    saved?.type === "changesReport"
      ? { from: saved.dateFrom, to: saved.dateTo }
      : last30DaysIsoRange();

  const [name, setName] = useState(
    () => saved?.name ?? defaultScopedReportName(ui.defaultNamePrefix),
  );
  const [format, setFormat] = useState<ReportFormat>(
    () => saved?.format ?? getDefaultFormat(type),
  );
  const [adminDefault] = useState(() =>
    isLeaderOnly ? null : adminScopeDefault(initialScope, committeeLists),
  );
  const [scope, setScope] = useState<Scope>(
    // A saved town that's no longer a choice leaves the town to pick, rather
    // than widening the report to the whole county.
    isLeaderOnly || adminDefault !== null || saved?.scope === "jurisdiction"
      ? "jurisdiction"
      : "countywide",
  );
  const [cityTown, setCityTown] = useState(adminDefault?.cityTown ?? "");
  const [legDistrict, setLegDistrict] = useState<number | undefined>(
    adminDefault?.legDistrict,
  );
  const [assignmentIndex, setAssignmentIndex] = useState(() =>
    leaderAssignmentDefault(initialScope, leaderAssignments),
  );
  // A town that's gone has to be picked, but these would change the scope unseen.
  const [savedScopeGone] = useState(() => {
    if (!saved) return false;
    const { cityTown: town, legDistrict: ld = null } = saved;
    if (!isLeaderOnly) {
      return adminDefault !== null && (adminDefault.legDistrict ?? null) !== ld;
    }
    const assignment = leaderAssignments[assignmentIndex];
    return (
      assignment !== undefined &&
      (assignment.cityTown !== town || assignment.legDistrict !== ld)
    );
  });
  const [meetingDate, setMeetingDate] = useState(
    saved?.type === "signInSheet" ? (saved.meetingDate ?? "") : "",
  );
  const [meetingName, setMeetingName] = useState(
    saved?.type === "signInSheet" ? (saved.meetingName ?? "") : "",
  );
  const [vacancyFilter, setVacancyFilter] = useState<VacancyFilter>(
    saved?.type === "vacancyReport" ? saved.vacancyFilter : "vacantOnly",
  );
  const [rosterFields, setRosterFields] = useState<RosterFields>(() =>
    saved?.type === "committeeRoster"
      ? savedRosterFields(saved)
      : defaultRosterFields(getDefaultFormat(type)),
  );
  const [dateFrom, setDateFrom] = useState(defaultRange.from);
  const [dateTo, setDateTo] = useState(defaultRange.to);
  const [failure, setFailure] = useState<string | null>(null);
  const errors = useFieldErrors(ERROR_FIELDS);

  const cities = useMemo(() => {
    const set = new Set(committeeLists.map((c) => c.cityTown));
    return Array.from(set).sort();
  }, [committeeLists]);

  const legDistricts = useMemo(
    () => legDistrictsIn(committeeLists, cityTown),
    [committeeLists, cityTown],
  );

  const showLegDistrict =
    !isLeaderOnly && picksLegDistrict(cityTown, legDistricts);

  const selectedAssignment: LeaderAssignment | undefined =
    leaderAssignments[assignmentIndex];
  const leaderHasNoAssignment = isLeaderOnly && !selectedAssignment;

  const generateReportMutation = useGenerateReport<GenerateReportData>({
    // The payload's format: the field can change while the request runs.
    onSuccess: ({ reportId }, payload) =>
      onQueued({
        reportId,
        type,
        format: payload?.format === "pdf" ? "pdf" : "xlsx",
      }),
    onError: (error) => {
      const message = failureMessage(error, messages.errorFallback);
      setFailure(message);
      onFailed?.(message);
      errors.focusAlert();
    },
  });

  /** Shows any problems next to their fields; true if there are none. */
  function validate(): boolean {
    const found: Partial<Record<ErrorField, string>> = {};
    if (!name.trim()) {
      found.name = "Report name is required";
    }
    if (!isLeaderOnly && scope === "jurisdiction" && !cityTown) {
      found.cityTown = "City/Town selection is required for jurisdiction scope";
    }
    if (type === "changesReport") {
      if (!dateFrom) found.dateFrom = "Start date is required";
      if (!dateTo) found.dateTo = "End date is required";
    }
    return !errors.show(found);
  }

  /** Switches format and resets Phone to that format's default; other picks carry over. */
  const handleFormatChange = (next: ReportFormat) => {
    setFormat(next);
    setRosterFields((prev) => ({
      ...prev,
      telephone: defaultRosterFields(next).telephone,
    }));
  };

  const showRosterPdfNote =
    type === "committeeRoster" &&
    format === "pdf" &&
    (rosterFields.mailingAddress || rosterFields.email);

  const handleCityChange = (value: string) => {
    setCityTown(value);
    setLegDistrict(undefined);
    errors.clear(["cityTown"]);
  };

  const jurisdictionFields = (): {
    cityTown?: string;
    legDistrict?: number;
  } => {
    if (isLeaderOnly) {
      if (!selectedAssignment) return {};
      return {
        cityTown: selectedAssignment.cityTown,
        ...(selectedAssignment.legDistrict != null
          ? { legDistrict: selectedAssignment.legDistrict }
          : {}),
      };
    }
    if (scope !== "jurisdiction") return {};
    return {
      ...(cityTown ? { cityTown } : {}),
      ...(legDistrict !== undefined ? { legDistrict } : {}),
    };
  };

  const buildPayload = (): ScopedReportData => {
    const base = {
      type,
      name: name.trim(),
      scope,
      ...jurisdictionFields(),
    };

    switch (type) {
      case "signInSheet":
        return {
          ...base,
          type: "signInSheet",
          format: "pdf",
          ...(meetingDate ? { meetingDate } : {}),
          ...(meetingName.trim() ? { meetingName: meetingName.trim() } : {}),
        };
      case "committeeRoster":
        return {
          ...base,
          type: "committeeRoster",
          format,
          includeFields: COMMITTEE_ROSTER_INCLUDE_FIELDS.filter(
            (field) => rosterFields[field],
          ),
          xlsxConfig: {
            includeCompoundFields: {
              name: true,
              address: rosterFields.address,
              mailingAddress: rosterFields.mailingAddress,
            },
          },
        };
      case "designationWeightSummary":
        return {
          ...base,
          type: "designationWeightSummary",
          format,
        };
      case "vacancyReport":
        return {
          ...base,
          type: "vacancyReport",
          format,
          vacancyFilter,
        };
      case "changesReport":
        return {
          ...base,
          type: "changesReport",
          format,
          dateFrom,
          dateTo,
        };
      case "petitionOutcomesReport":
        return {
          ...base,
          type: "petitionOutcomesReport",
          format,
        };
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (leaderHasNoAssignment || generateReportMutation.loading) return;
    setFailure(null);
    if (!validate()) return;
    // `onError` has already shown a failure.
    await generateReportMutation.mutate(buildPayload()).catch(() => undefined);
  };

  const legDistrictId = `${errors.inputId("cityTown")}-ld`;
  const cityTownField = errors.fieldProps("cityTown");

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={`${ui.gridTitle} options`}
      className="flex min-h-0 flex-1 flex-col"
    >
      <ActionDrawerBody className="space-y-6">
        {failure !== null && (
          <ActionDrawerAlert
            title="Couldn't generate the report"
            alertRef={errors.alertRef}
          >
            {failure}
          </ActionDrawerAlert>
        )}
        <div className="space-y-2">
          <Label htmlFor={errors.inputId("name")}>Report Name</Label>
          <Input
            {...errors.fieldProps("name")}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              errors.clear(["name"]);
            }}
            placeholder="Enter report name"
          />
          {errors.fieldError("name")}
        </div>

        {formatDef.kind === "select" && (
          <div className="space-y-2">
            <Label htmlFor="reportFormat">Format</Label>
            <select
              id="reportFormat"
              value={format}
              onChange={(e) =>
                handleFormatChange(e.target.value as ReportFormat)
              }
              className="block border rounded px-3 py-2 w-full max-w-[120px]"
            >
              {formatDef.options.map((option) => (
                <option key={option} value={option}>
                  {option.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        )}

        {savedScopeGone && (
          <p className="text-sm text-warning-fg">
            The area this report covered isn&apos;t one of your choices now.
            Check the area below before you generate it.
          </p>
        )}

        {!isLeaderOnly && (
          <div className="space-y-2">
            <Label>Scope</Label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  value="countywide"
                  checked={scope === "countywide"}
                  onChange={() => {
                    setScope("countywide");
                    setCityTown("");
                    setLegDistrict(undefined);
                    errors.clear(["cityTown"]);
                  }}
                  className="accent-primary"
                />
                <span className="text-sm">Countywide</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  value="jurisdiction"
                  checked={scope === "jurisdiction"}
                  onChange={() => setScope("jurisdiction")}
                  className="accent-primary"
                />
                <span className="text-sm">By Jurisdiction</span>
              </label>
            </div>
          </div>
        )}

        {isLeaderOnly && (
          <div className="space-y-2">
            {!selectedAssignment ? (
              <p className="text-sm text-muted-foreground">
                {NO_ASSIGNMENT_MESSAGE}
              </p>
            ) : leaderAssignments.length === 1 ? (
              <>
                <Label>Committee</Label>
                <p className="text-sm">
                  {formatLeaderAssignmentLabel(selectedAssignment)}
                </p>
              </>
            ) : (
              <>
                <Label htmlFor="leaderAssignment">Committee</Label>
                <select
                  id="leaderAssignment"
                  value={assignmentIndex}
                  onChange={(e) => setAssignmentIndex(Number(e.target.value))}
                  className="block border rounded px-3 py-2 w-full max-w-xs"
                >
                  {leaderAssignments.map((assignment, index) => (
                    <option
                      key={`${assignment.cityTown}-${assignment.legDistrict ?? "all"}`}
                      value={index}
                    >
                      {formatLeaderAssignmentLabel(assignment)}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}

        {!isLeaderOnly && scope === "jurisdiction" && (
          <div className="space-y-2">
            <Label htmlFor={cityTownField.id}>City/Town</Label>
            {/* The combobox takes no ref, so the wrapper finds its button. */}
            <div
              ref={(el) =>
                cityTownField.ref(el?.querySelector("button") ?? null)
              }
            >
              <ComboboxDropdown
                modal
                id={cityTownField.id}
                items={cities.map((c) => ({ label: c, value: c }))}
                initialValue={cityTown}
                displayLabel="Select City/Town"
                ariaLabel={
                  cityTown ? `City/Town: ${cityTown}` : "Select City/Town"
                }
                ariaDescribedBy={cityTownField["aria-describedby"]}
                onSelect={handleCityChange}
              />
            </div>
            {errors.fieldError("cityTown")}
          </div>
        )}

        {showLegDistrict && (
          <div className="space-y-2">
            <Label htmlFor={legDistrictId}>Legislative District</Label>
            {/* Puts the button on its own line, under the label. */}
            <div>
              <ComboboxDropdown
                modal
                id={legDistrictId}
                items={legDistricts.map((d) => ({
                  label: String(d),
                  value: String(d),
                }))}
                initialValue={
                  legDistrict !== undefined ? String(legDistrict) : ""
                }
                displayLabel="Select Legislative District"
                clearLabel="Clear Legislative District"
                ariaLabel={
                  legDistrict !== undefined
                    ? `Legislative District: ${legDistrict}`
                    : "Select Legislative District"
                }
                onSelect={(value) =>
                  setLegDistrict(value ? Number(value) : undefined)
                }
              />
            </div>
          </div>
        )}

        {type === "committeeRoster" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium leading-none">
              Include
            </legend>
            <div className="flex flex-wrap gap-4 pt-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked
                  disabled
                  className="accent-primary"
                />
                <span className="text-sm">Name</span>
              </label>
              {ROSTER_FIELD_OPTIONS.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex items-center gap-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={rosterFields[key]}
                    onChange={(e) =>
                      setRosterFields((prev) => ({
                        ...prev,
                        [key]: e.target.checked,
                      }))
                    }
                    className="accent-primary"
                  />
                  <span className="text-sm">{label}</span>
                </label>
              ))}
            </div>
            {showRosterPdfNote && (
              <p className="text-sm text-muted-foreground">
                {ROSTER_PDF_CUTOFF_NOTE}
              </p>
            )}
          </fieldset>
        )}

        {type === "signInSheet" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="meetingName">Meeting Name (optional)</Label>
              <Input
                id="meetingName"
                type="text"
                maxLength={100}
                value={meetingName}
                onChange={(e) => setMeetingName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="meetingDate">Meeting Date (optional)</Label>
              <Input
                id="meetingDate"
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
              />
            </div>
          </>
        )}

        {type === "vacancyReport" && (
          <div className="space-y-2">
            <Label>Vacancy Filter</Label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="vacancyFilter"
                  value="vacantOnly"
                  checked={vacancyFilter === "vacantOnly"}
                  onChange={() => setVacancyFilter("vacantOnly")}
                  className="accent-primary"
                />
                <span className="text-sm">Vacant only</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="vacancyFilter"
                  value="all"
                  checked={vacancyFilter === "all"}
                  onChange={() => setVacancyFilter("all")}
                  className="accent-primary"
                />
                <span className="text-sm">Show all</span>
              </label>
            </div>
          </div>
        )}

        {type === "changesReport" && (
          <div className="flex gap-4">
            <div className="space-y-2 flex-1">
              <Label htmlFor={errors.inputId("dateFrom")}>Start Date</Label>
              <Input
                {...errors.fieldProps("dateFrom")}
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  errors.clear(["dateFrom"]);
                }}
              />
              {errors.fieldError("dateFrom")}
            </div>
            <div className="space-y-2 flex-1">
              <Label htmlFor={errors.inputId("dateTo")}>End Date</Label>
              <Input
                {...errors.fieldProps("dateTo")}
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  errors.clear(["dateTo"]);
                }}
              />
              {errors.fieldError("dateTo")}
            </div>
          </div>
        )}
      </ActionDrawerBody>
      <ActionDrawerFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={generateReportMutation.loading || leaderHasNoAssignment}
        >
          {generateReportMutation.loading
            ? "Generating..."
            : messages.submitLabel}
        </Button>
      </ActionDrawerFooter>
    </form>
  );
}
