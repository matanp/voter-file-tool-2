"use client";

import React from "react";
import { IMPORT_TIMEOUT_MS, XlsxUploadCard } from "~/components/admin/XlsxUploadCard";
import type {
  SkippedRowGroup,
  WeightedTableImportResponse,
  WeightSkipReason,
} from "~/lib/lted/weightedTableImport";

const SKIP_REASON_LABELS: Record<WeightSkipReason, string> = {
  blankWeight: "The weight is blank",
  unreadableWeight: "The weight isn't a number of 0 or more",
  unreadableLted: "The LTED is blank or can't be read",
  ambiguous: "More than one committee fits the LTED",
  repeated: "A later row for the same committee was used instead",
  noCommittee: "No committee has this LTED this term",
};

const SkippedRows = ({ group }: { group: SkippedRowGroup }) => {
  const unlisted = group.count - group.rows.length;
  return (
    <li>
      <details>
        <summary className="cursor-pointer">
          {SKIP_REASON_LABELS[group.reason]}: {group.count}
        </summary>
        <p className="mt-1 break-words pl-4 text-muted-foreground">
          {group.rows
            .map(({ row, lted }) => (lted ? `${lted} (row ${row})` : `Row ${row}`))
            .join(", ")}
          {unlisted > 0 && `, and ${unlisted} more`}
        </p>
      </details>
    </li>
  );
};

const WeightedTableImportSummary = ({
  matched,
  skipped,
}: WeightedTableImportResponse) => {
  const skippedCount = skipped.reduce((sum, group) => sum + group.count, 0);
  return (
    <div className="space-y-2">
      <p className="font-medium">
        {matched === 0
          ? "No weights were imported."
          : `Imported weights for ${matched} ${matched === 1 ? "committee" : "committees"}.`}
      </p>
      {skippedCount > 0 && (
        <>
          <p>
            Skipped {skippedCount} {skippedCount === 1 ? "row" : "rows"}. Skipped rows
            don&apos;t change any weights.
          </p>
          <ul className="space-y-1">
            {skipped.map((group) => (
              <SkippedRows key={group.reason} group={group} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export const WeightedTableImport = () => {
  return (
    <XlsxUploadCard<WeightedTableImportResponse>
      endpoint="/api/admin/weightedTable/import"
      formFieldName="weightedTable"
      title="Weighted Table Import"
      label="Weighted Table (Excel)"
      inputId="weighted-table-file"
      timeout={IMPORT_TIMEOUT_MS}
      noFileDescription="Please select a Weighted Table Excel file"
      description='Import LTED weights from the MCDC Weighted Table Excel file. The first sheet needs "LTED" and "Weighted Vote" columns. Matches committees by leg district and election district.'
      nothingImported={(data) =>
        data.matched === 0
          ? { title: "No weights were imported", description: "Every row was skipped." }
          : null
      }
      renderResult={(data) => <WeightedTableImportSummary {...data} />}
    />
  );
};
