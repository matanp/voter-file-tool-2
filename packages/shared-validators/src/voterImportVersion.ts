import { z } from 'zod';

/** Which voter file an import is: its year, and its place among that year's files. */
export type ImportVersion = { year: number; recordEntryNumber: number };

/** What an import needs the user to confirm, because it's allowed but probably a typo. */
export const importVersionWarningCodeSchema = z.enum([
  'sameEntry',
  'skipsEntry',
  'futureYear',
]);
export type ImportVersionWarningCode = z.infer<
  typeof importVersionWarningCodeSchema
>;

export type ImportVersionWarning = {
  code: ImportVersionWarningCode;
  message: string;
};

export function formatImportVersion(version: ImportVersion): string {
  return `${version.year} entry ${version.recordEntryNumber}`;
}

/** Negative when `a` is older than `b`, 0 when they're the same, positive when newer. */
export function compareImportVersions(
  a: ImportVersion,
  b: ImportVersion,
): number {
  return a.year - b.year || a.recordEntryNumber - b.recordEntryNumber;
}

/** The entry number the next file for `year` should have. */
export function nextEntryNumber(
  latest: ImportVersion | null,
  year: number,
): number {
  return latest?.year === year ? latest.recordEntryNumber + 1 : 1;
}

export function olderImportMessage(
  requested: ImportVersion,
  latest: ImportVersion,
): string {
  return `${formatImportVersion(requested)} is older than the latest import, ${formatImportVersion(latest)}, so it can't be imported.`;
}

export function sameImportMessage(version: ImportVersion): string {
  return `${formatImportVersion(version)} was already imported, fully or in part. Importing it again adds voters that are missing, but doesn't update voters already saved from it.`;
}

/**
 * Compares a requested import with the latest one in the database (null when
 * there is none). `refusal` can't be overridden; each warning can be confirmed.
 */
export function checkImportVersion(
  requested: ImportVersion,
  latest: ImportVersion | null,
  currentYear: number,
): { refusal: string | null; warnings: ImportVersionWarning[] } {
  const order = latest ? compareImportVersions(requested, latest) : 1;
  if (latest && order < 0) {
    return { refusal: olderImportMessage(requested, latest), warnings: [] };
  }

  const warnings: ImportVersionWarning[] = [];
  if (order === 0) {
    warnings.push({ code: 'sameEntry', message: sameImportMessage(requested) });
  }
  const expected = nextEntryNumber(latest, requested.year);
  // With nothing imported yet, any entry number can be the first.
  if (latest && requested.recordEntryNumber > expected) {
    warnings.push({
      code: 'skipsEntry',
      message: `${formatImportVersion(requested)} skips ahead: the latest import is ${formatImportVersion(latest)}, so the next for ${requested.year} is entry ${expected}. After this import, lower entry numbers can't be imported.`,
    });
  }
  if (requested.year > currentYear) {
    warnings.push({
      code: 'futureYear',
      message: `${requested.year} is after the current year, ${currentYear}. After this import, files from earlier years can't be imported.`,
    });
  }
  return { refusal: null, warnings };
}
