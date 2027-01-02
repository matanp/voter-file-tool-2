"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import {
  PresignedUploadReportForm,
  type PresignedUploadReportFormSpec,
} from "~/components/admin/PresignedUploadReportForm";
import {
  VOTER_FILE_LAYOUTS,
  checkImportVersion,
  formatImportVersion,
  importYearRange,
  isImportYear,
  nextEntryNumber,
  type ImportVersion,
  type ReportTypeKey,
  type VoterFileLayoutId,
} from "@voter-file-tool/shared-validators";

const VOTER_IMPORT_TYPE: ReportTypeKey = "voterImport";

export const voterImportSpec: PresignedUploadReportFormSpec = {
  title: "Voter File Import",
  nameField: {
    id: "voterImportName",
    label: "Import Name",
    placeholder: "e.g., 2025 General Voter File",
    requiredError: "Import name is required",
  },
  fileField: {
    id: "voterFile",
    label: "Voter File (.txt or .csv)",
    accept: ".txt,.csv",
    chooseLabel: "Choose Voter File",
    requiredError: "Voter file is required",
    readyMessage: "ready for import",
  },
  upload: {
    endpoint: "/api/getVoterFileUploadUrl",
    maxSize: 500 * 1024 * 1024,
  },
  submit: {
    idleLabel: "Upload and Import Voter File",
    generatingLabel: "Starting Import...",
    successMessage:
      "Voter import started successfully! You can track the progress in the Reports page.",
  },
  buildPayload: ({ name, fileKey, fileName }) => ({
    type: VOTER_IMPORT_TYPE,
    name,
    format: "txt",
    fileKey,
    fileName,
  }),
};

type VoterImportProps = {
  /** The file layouts for this database's county. */
  layouts: VoterFileLayoutId[];
  /** The newest version any voter was saved from, or null before the first import. */
  latestImport: ImportVersion | null;
  /** This year in the App Time Zone. */
  currentYear: number;
};

export const VoterImport = ({
  layouts,
  latestImport,
  currentYear,
}: VoterImportProps) => {
  const router = useRouter();
  const [pickedLayout, setPickedLayout] = useState<VoterFileLayoutId | null>(
    null,
  );
  const layout = pickedLayout ?? (layouts.length === 1 ? layouts[0] : undefined);
  // What the user typed, or null while a field still shows its suggestion.
  const [yearText, setYearText] = useState<string | null>(null);
  const [entryText, setEntryText] = useState<string | null>(null);
  // The version and warnings the box was ticked for; any change unticks it.
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);

  const suggestedYear = Math.max(currentYear, latestImport?.year ?? 0);
  const year = yearText === null ? suggestedYear : Number(yearText);
  const yearValid = Number.isInteger(year) && isImportYear(year, currentYear);
  const suggestedEntry = nextEntryNumber(
    latestImport,
    yearValid ? year : suggestedYear,
  );
  const recordEntryNumber =
    entryText === null ? suggestedEntry : Number(entryText);
  const entryValid =
    Number.isInteger(recordEntryNumber) && recordEntryNumber >= 1;

  const { refusal, warnings } =
    yearValid && entryValid
      ? checkImportVersion(
          { year, recordEntryNumber },
          latestImport,
          currentYear,
        )
      : { refusal: null, warnings: [] };
  const warningCodes = warnings.map(({ code }) => code);
  const warningKey = [year, recordEntryNumber, ...warningCodes].join("/");
  const confirmed = confirmedKey === warningKey;

  return (
    <PresignedUploadReportForm
      spec={voterImportSpec}
      renderExtraFields={() => (
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="layout">File Layout</Label>
            <Select
              value={layout ?? ""}
              onValueChange={(value) =>
                setPickedLayout(layouts.find((id) => id === value) ?? null)
              }
            >
              <SelectTrigger id="layout" aria-describedby="layoutHelp">
                <SelectValue placeholder="Choose the kind of file" />
              </SelectTrigger>
              <SelectContent>
                {layouts.map((id) => (
                  <SelectItem key={id} value={id}>
                    {VOTER_FILE_LAYOUTS[id].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="layoutHelp" className="text-sm text-muted-foreground">
              A file whose columns don&apos;t match this layout isn&apos;t
              imported.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="year">Year</Label>
              <Input
                id="year"
                type="number"
                min={importYearRange(currentYear).min}
                max={importYearRange(currentYear).max}
                value={yearText ?? String(suggestedYear)}
                onChange={(e) => setYearText(e.target.value)}
                aria-describedby="latestImport"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="recordEntryNumber">Record Entry Number</Label>
              <Input
                id="recordEntryNumber"
                type="number"
                min="1"
                value={entryText ?? String(suggestedEntry)}
                onChange={(e) => setEntryText(e.target.value)}
                aria-describedby="latestImport"
                required
              />
            </div>
          </div>
          <p id="latestImport" className="text-sm text-muted-foreground">
            {latestImport
              ? `Latest import: ${formatImportVersion(latestImport)}. If it failed partway, enter its number again.`
              : "No voter file has been imported yet."}
          </p>

          {refusal && (
            <Alert variant="destructive">
              <AlertDescription>{refusal}</AlertDescription>
            </Alert>
          )}
          {warnings.length > 0 && (
            <Alert variant="warning">
              <AlertDescription className="space-y-3">
                {warnings.map(({ code, message }) => (
                  <p key={code}>{message}</p>
                ))}
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="confirmImportVersion"
                    className="border-amber-700"
                    checked={confirmed}
                    onCheckedChange={(checked) =>
                      setConfirmedKey(checked === true ? warningKey : null)
                    }
                  />
                  <Label htmlFor="confirmImportVersion">
                    {warningCodes.includes("sameEntry")
                      ? "Import this entry again"
                      : `Import it as ${formatImportVersion({ year, recordEntryNumber })}`}
                  </Label>
                </div>
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
      validateExtra={() => {
        if (!layout) {
          return "Choose the file's layout";
        }
        if (!yearValid) {
          return "Year must be last year, this year or next year";
        }
        if (!entryValid) {
          return "Record entry number must be at least 1";
        }
        if (refusal) {
          return "Change the year or entry number: it can't be older than the latest import.";
        }
        if (warnings.length > 0 && !confirmed) {
          return "Check the year and entry number, then tick the box to confirm them.";
        }
        return null;
      }}
      extendPayload={(base) => ({
        ...base,
        layout,
        year,
        recordEntryNumber,
        confirmedWarnings: warningCodes,
      })}
      onSuccessReset={() => {
        setYearText(null);
        setEntryText(null);
        setConfirmedKey(null);
        router.refresh();
      }}
      // The server may have refused because another import finished meanwhile:
      // load the new latest version, so the form shows what to confirm. Keep the
      // submitted version, or the fields would move on to the next suggestion
      // and a second click would import this file under the wrong number.
      onSubmitError={() => {
        setYearText(String(year));
        setEntryText(String(recordEntryNumber));
        router.refresh();
      }}
    />
  );
};
