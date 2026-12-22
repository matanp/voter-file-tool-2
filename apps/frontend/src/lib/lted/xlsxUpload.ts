import * as xlsx from "xlsx";

export type XlsxRow = Record<string, string | number>;

export type UploadFile = {
  arrayBuffer: () => Promise<ArrayBuffer>;
};

export type SheetPreference = "first" | "preferNewLtedMatrix";

export type ParseXlsxResult =
  | { ok: true; rows: XlsxRow[] }
  | { ok: false; error: string };

/** Duck-type guard for multipart file uploads with arrayBuffer(). */
export function isUploadFile(value: unknown): value is UploadFile {
  return (
    typeof value === "object" &&
    value !== null &&
    "arrayBuffer" in value &&
    typeof (value as { arrayBuffer?: unknown }).arrayBuffer === "function"
  );
}

/** Return the first defined value from a row for the given header keys. */
export function getRowValue(row: XlsxRow, ...keys: string[]): string | number {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return "";
}

/** Select a worksheet from a parsed workbook per sheet preference. */
function selectSheet(
  workbook: xlsx.WorkBook,
  sheetPreference: SheetPreference,
): xlsx.WorkSheet | undefined {
  if (sheetPreference === "preferNewLtedMatrix") {
    return (
      workbook.Sheets.NEW_LTED_Matrix ??
      workbook.Sheets[workbook.SheetNames[0] ?? ""]
    );
  }
  return workbook.Sheets[workbook.SheetNames[0] ?? ""];
}

/** Parse xlsx bytes into JSON rows using the configured sheet preference. */
export function parseXlsxBuffer(
  buf: Buffer,
  options: { sheetPreference: SheetPreference },
): ParseXlsxResult {
  const workbook = xlsx.read(buf);
  const sheet = selectSheet(workbook, options.sheetPreference);

  if (!sheet) {
    return { ok: false, error: "No sheet found in workbook" };
  }

  const rows = xlsx.utils.sheet_to_json<XlsxRow>(sheet);
  return { ok: true, rows };
}

/** Parse an uploaded xlsx file into JSON rows. */
export async function parseXlsxUpload(
  file: UploadFile,
  options: { sheetPreference: SheetPreference },
): Promise<ParseXlsxResult> {
  const buf = Buffer.from(await file.arrayBuffer());
  return parseXlsxBuffer(buf, options);
}

/** sheet_to_json drops error cells such as #N/A, as if they were blank. Keep their text. */
function errorCellsToText(sheet: xlsx.WorkSheet): void {
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith("!")) continue;
    const { t, w } = cell as xlsx.CellObject;
    if (t === "e") {
      const text = w ?? "#ERROR";
      sheet[address] = { t: "s", v: text, w: text } satisfies xlsx.CellObject;
    }
  }
}

export type XlsxTableRow<K extends string> = {
  /** Row number as the spreadsheet shows it. */
  rowNumber: number;
  cells: Record<K, unknown>;
};

export type ParseXlsxTableResult<K extends string> =
  | { ok: true; rows: XlsxTableRow<K>[] }
  | { ok: false; error: string };

/**
 * Parse an uploaded xlsx file that must have certain columns and at least one data row.
 * `columns` maps each key to its accepted headers, the expected one first. A column is
 * settled once from the header row, so a blank cell never falls back to another column.
 * Spaces around a header don't matter. An Excel error cell comes back as its text.
 */
export async function parseXlsxTableUpload<K extends string>(
  file: UploadFile,
  options: {
    sheetPreference: SheetPreference;
    columns: Record<K, readonly [string, ...string[]]>;
  },
): Promise<ParseXlsxTableResult<K>> {
  const buf = Buffer.from(await file.arrayBuffer());
  let sheet: xlsx.WorkSheet | undefined;
  try {
    sheet = selectSheet(xlsx.read(buf), options.sheetPreference);
  } catch {
    return { ok: false, error: "This file can't be read as an Excel spreadsheet." };
  }
  if (!sheet) {
    return { ok: false, error: "No sheet found in workbook" };
  }

  errorCellsToText(sheet);

  // Formatted text (`raw: false`), because sheet_to_json keys rows by it. Excel's
  // accounting styles pad it: "Weighted Vote" becomes " Weighted Vote ".
  const [headerRow = []] = xlsx.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
  });
  /** Trimmed header to its key in sheet_to_json's rows. */
  const headers = new Map<string, string>();
  for (const cell of Array.from(headerRow)) {
    const header = String(cell ?? "");
    if (!headers.has(header.trim())) headers.set(header.trim(), header);
  }
  const columns = Object.entries(options.columns) as [K, readonly [string, ...string[]]][];
  const found = columns.map(
    ([key, accepted]) => {
      const name = accepted.find((candidate) => headers.has(candidate));
      return [key, name === undefined ? undefined : headers.get(name)] as const;
    },
  );
  if (found.some(([, header]) => header === undefined)) {
    const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(" and ");
    const missing = columns.filter((_, i) => found[i]![1] === undefined);
    return {
      ok: false,
      error:
        `The first row must have the columns ${quoted(columns.map(([, names]) => names[0]))}. ` +
        `Missing: ${quoted(missing.map(([, names]) => names[0]))}. Nothing was imported.`,
    };
  }

  // sheet_to_json drops blank rows, and tags each row with its 0-based sheet row.
  const rows = xlsx.utils
    .sheet_to_json<Record<string, unknown> & { __rowNum__: number }>(sheet)
    .map((row) => ({
      rowNumber: row.__rowNum__ + 1,
      cells: Object.fromEntries(
        found.map(([key, header]) => [key, row[header!]]),
      ) as Record<K, unknown>,
    }));
  if (rows.length === 0) {
    return {
      ok: false,
      error: "The file has no rows under its header row. Nothing was imported.",
    };
  }
  return { ok: true, rows };
}
