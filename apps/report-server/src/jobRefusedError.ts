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
