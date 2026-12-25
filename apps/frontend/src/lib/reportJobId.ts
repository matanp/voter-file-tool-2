/** One run of a report: "Try again" reuses the report and raises `attempt`. */
export type ReportAttempt = { id: string; attempt: number };

/** Prisma's `cuid()` ids are 25 characters, so a longer id has a suffix. */
const RERUN_JOB_ID = /^(c[0-9a-z]{24})r(\d+)$/;

/**
 * The job id the report server gets and sends back. The first attempt uses the
 * report's own id. Later ones add a suffix, because the callback carries
 * nothing else that says which attempt it answers. The report server accepts
 * only ids that look like a cuid, so the suffix can't have punctuation.
 */
export function reportJobId({ id, attempt }: ReportAttempt): string {
  return attempt === 1 ? id : `${id}r${attempt}`;
}

/** The inverse of `reportJobId`. */
export function parseReportJobId(jobId: string): ReportAttempt {
  const [, id, attempt] = RERUN_JOB_ID.exec(jobId) ?? [];
  return id ? { id, attempt: Number(attempt) } : { id: jobId, attempt: 1 };
}
