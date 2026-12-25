/**
 * The Ably channel a report's status is published on. A token's capability is
 * the same name with `*` for the job id, so the user id has to come first.
 */
export function reportStatusChannel(userId: string, jobId: string): string {
  return `report-status:${userId}:${jobId}`;
}
