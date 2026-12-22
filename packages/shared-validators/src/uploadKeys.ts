/** Where the Admin upload routes put files, and the only place jobs may read them from. */
export const VOTER_FILE_UPLOAD_PREFIX = 'voter-file-uploads/';
export const CSV_UPLOAD_PREFIX = 'csv-uploads/';

type UploadPrefix = typeof VOTER_FILE_UPLOAD_PREFIX | typeof CSV_UPLOAD_PREFIX;

/** True for a file directly under `prefix`, not in a folder below it. */
export function isUploadKey(key: string, prefix: UploadPrefix): boolean {
  const name = key.startsWith(prefix) ? key.slice(prefix.length) : '';
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/');
}
