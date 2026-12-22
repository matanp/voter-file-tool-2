/**
 * The years an import may be for: last year, this year and next year. A
 * far-off year would make every later import look older than this one.
 */
export function importYearRange(): { min: number; max: number } {
  const year = new Date().getFullYear();
  return { min: year - 1, max: year + 1 };
}

export function isImportYear(year: number): boolean {
  const { min, max } = importYearRange();
  return year >= min && year <= max;
}

/**
 * Voter import result statistics
 */
export interface VoterImportResult {
  recordsProcessed: number;
  recordsCreated: number;
  recordsUpdated: number;
  dropdownsUpdated: boolean;
}
