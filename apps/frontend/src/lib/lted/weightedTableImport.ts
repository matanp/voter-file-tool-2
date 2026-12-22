/** The weighted-table import's reply, shared by the route and the import card. */

/** Why a row changed no weight, in the order the import card lists them. */
export const WEIGHT_SKIP_REASONS = [
  "blankWeight",
  "unreadableWeight",
  "unreadableLted",
  "ambiguous",
  "repeated",
  "noCommittee",
] as const;

export type WeightSkipReason = (typeof WEIGHT_SKIP_REASONS)[number];

export type SkippedRow = {
  /** Row number as the spreadsheet shows it, counting the header as row 1. */
  row: number;
  /** The LTED cell as the file has it; empty when the cell is blank. */
  lted: string;
};

export type SkippedRowGroup = {
  reason: WeightSkipReason;
  count: number;
  /** The first `SKIPPED_ROWS_LISTED` of the `count` rows. */
  rows: SkippedRow[];
};

/** Listed per reason, so the many LTEDs without a committee can't crowd out a blank weight. */
export const SKIPPED_ROWS_LISTED = 50;

export type WeightedTableImportResponse = {
  success: true;
  /** Committees whose weight now comes from the file, whether or not it changed. */
  matched: number;
  /** Reasons that apply to at least one row. */
  skipped: SkippedRowGroup[];
};

/** Spreadsheet text for a weight: plain digits with an optional decimal part. */
const PLAIN_DECIMAL = /^(\d+\.?\d*|\.\d+)$/;

export type ParsedWeight =
  | { ok: true; weight: number }
  | { ok: false; reason: "blankWeight" | "unreadableWeight" };

/** Reads a "Weighted Vote" cell. Only a finite number of 0 or more is a weight. */
export function parseWeightCell(value: unknown): ParsedWeight {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0
      ? { ok: true, weight: value }
      : { ok: false, reason: "unreadableWeight" };
  }
  const text = String(value ?? "").trim();
  if (text === "") return { ok: false, reason: "blankWeight" };
  return PLAIN_DECIMAL.test(text)
    ? { ok: true, weight: Number(text) }
    : { ok: false, reason: "unreadableWeight" };
}
