/**
 * The years an import may be for: last year, this year and next year. A
 * far-off year would make every later import look older than this one.
 */
export function importYearRange(currentYear = new Date().getFullYear()): {
  min: number;
  max: number;
} {
  return { min: currentYear - 1, max: currentYear + 1 };
}

export function isImportYear(year: number, currentYear?: number): boolean {
  const { min, max } = importYearRange(currentYear);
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
