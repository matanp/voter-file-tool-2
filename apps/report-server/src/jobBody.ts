import { gunzipSync } from 'node:zlib';

/** Above the 4.5 MB request body Vercel allows, so any job the frontend can accept fits. */
export const MAX_JOB_JSON_BYTES = 5 * 1024 * 1024;

/** Throws an error that `isTooLarge` recognises once the output passes MAX_JOB_JSON_BYTES. */
export function gunzipJob(body: Buffer): Buffer {
  return gunzipSync(body, { maxOutputLength: MAX_JOB_JSON_BYTES });
}

export function isTooLarge(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ERR_BUFFER_TOO_LARGE';
}
