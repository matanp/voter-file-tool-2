import type { ReportCompleteWebhookPayload } from '@voter-file-tool/shared-validators';

/**
 * The worker declined a job, rather than failing at it. The Reports page shows
 * the message, so it must be a sentence for the user and hold no voter data.
 */
export class JobRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobRefusedError';
  }
}

export function jobFailedPayload(
  jobId: string,
  error: Error,
): ReportCompleteWebhookPayload {
  return {
    success: false,
    error: error.message,
    ...(error instanceof JobRefusedError ? { refusal: error.message } : {}),
    jobId,
  };
}
