import type { VoterRecordArchiveStrings } from '../types';
import { VoterFileRefusedError } from '../voterFileRefusedError';
import { exampleVoterRecord } from '../voterRecordProcessor';

export type VoterField = keyof typeof exampleVoterRecord;
type DateField = 'DOB' | 'lastUpdate' | 'originalRegDate';

/** Counts one value the layout dropped or changed. `what` is shown to the user. */
type NoteChange = (what: string) => void;

/** One row's cells by column name. `occurrence` picks between columns with the same name, from 1. */
type GetCell<Column extends string> = (
  column: Column,
  occurrence?: number,
) => string;

type FieldSource<Column extends string> =
  /** The column, exactly as the file has it. */
  | Column
  /** Built from one or more columns. */
  | ((get: GetCell<Column>, note: NoteChange) => string)
  /** The file has no such column. */
  | null;

type LayoutDefinition<Column extends string> = {
  /** The file's columns in order. With a header, its exact text. */
  columns: readonly Column[];
  hasHeader: boolean;
  /** The most columns a file can have, when unread ones follow `columns`. Default: none do. */
  maxColumns?: number;
  fields: Record<VoterField, FieldSource<Column>>;
  voterId: RegExp;
  /** Dates that may be blank. Any other blank date stops the import. */
  blankDates: readonly DateField[];
  /** True if a blank ward means the voter's town has no wards. It is saved as ward `000`. */
  blankWardIsNoDistrict: boolean;
  /** The voter status column and the codes to accept, or null when the file has no status. */
  status: { column: Column; accepted: readonly string[] } | null;
};

export type VoterFileLayout = {
  hasHeader: boolean;
  /** Why a file with these cells in its first line doesn't fit, or null when it does. */
  firstLineRefusal: (cells: string[]) => string | null;
  /** The row's values under the app's names. Throws a `VoterFileRefusedError` if it doesn't fit. */
  readRow: (cells: string[], note: NoteChange) => VoterRecordArchiveStrings;
};

const DATE_FIELDS: readonly string[] = [
  'DOB',
  'lastUpdate',
  'originalRegDate',
] satisfies DateField[];

export function defineLayout<const Column extends string>(
  definition: LayoutDefinition<Column>,
): VoterFileLayout {
  const { columns, hasHeader, voterId, status } = definition;
  const maxColumns = definition.maxColumns ?? columns.length;

  const positions = new Map<string, number[]>();
  columns.forEach((column, index) => {
    positions.set(column, [...(positions.get(column) ?? []), index]);
  });
  const positionOf = (column: string, occurrence?: number): number => {
    const found = positions.get(column) ?? [];
    if (occurrence === undefined && found.length > 1) {
      throw new Error(`The layout has more than one "${column}" column`);
    }
    const index = found[(occurrence ?? 1) - 1];
    if (index === undefined) {
      throw new Error(`The layout has no such "${column}" column`);
    }
    return index;
  };

  const sources = (Object.keys(exampleVoterRecord) as VoterField[]).map(
    (field) => {
      const source = definition.fields[field];
      return {
        field,
        source: typeof source === 'string' ? positionOf(source) : source,
        // A date column the file lacks is as blank as one that is allowed to be.
        blankDateAllowed:
          DATE_FIELDS.includes(field) &&
          (source === null ||
            definition.blankDates.some((dateField) => dateField === field)),
      };
    },
  );
  const statusPosition = status && positionOf(status.column);

  return {
    hasHeader,

    firstLineRefusal(cells) {
      if (cells.length < columns.length || cells.length > maxColumns) {
        const expected =
          maxColumns === columns.length
            ? `${columns.length}`
            : `${columns.length} to ${maxColumns}`;
        return `It has ${cells.length} columns, and that layout has ${expected}.`;
      }
      if (!hasHeader) return null;
      const wrong = columns.findIndex((column, index) => {
        // Some programs start a UTF-8 file with a byte order mark.
        const cell = index === 0 ? cells[0].replace(/^\uFEFF/, '') : cells[index];
        return cell !== column;
      });
      return wrong === -1
        ? null
        : `Column ${wrong + 1} of its header should be "${columns[wrong]}".`;
    },

    readRow(cells, note) {
      if (
        status &&
        statusPosition !== null &&
        !status.accepted.includes(cells[statusPosition].trim())
      ) {
        throw new VoterFileRefusedError(
          `The voter's status isn't one the import accepts (${status.accepted.join(', ')}).`,
        );
      }

      const get: GetCell<Column> = (column, occurrence) =>
        cells[positionOf(column, occurrence)];
      const row: Partial<Record<VoterField, string | null>> = {};
      for (const { field, source, blankDateAllowed } of sources) {
        const value =
          source === null
            ? ''
            : typeof source === 'number'
              ? cells[source]
              : source(get, note);
        row[field] = blankDateAllowed && value.trim() === '' ? null : value;
      }

      if (!voterId.test(row.VRCNUM ?? '')) {
        throw new VoterFileRefusedError(
          "The voter ID is blank or isn't in this county's format.",
        );
      }
      if (definition.blankWardIsNoDistrict && !row.L_T?.trim()) {
        row.L_T = '000';
      }
      return row as VoterRecordArchiveStrings;
    },
  };
}
