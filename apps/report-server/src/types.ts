// src/types.ts
// Purpose: Shared type definitions for report-server worksheet data

/** A day as Excel stores it: a serial number and the format that shows it as a date. */
export type WorksheetDateCell = { t: 'n'; v: number; z: string };

/** A single cell value in an XLSX worksheet */
export type WorksheetCell =
  | string
  | number
  | boolean
  | null
  | undefined
  | WorksheetDateCell;

/** A single row in an XLSX worksheet */
export type WorksheetRow = WorksheetCell[];

/** A 2D array of worksheet data (rows of cells) */
export type WorksheetData = WorksheetRow[];
