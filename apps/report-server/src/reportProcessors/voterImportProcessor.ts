// Voter import processor for report-server
// Purpose: Process voter file uploads from R2 and import them into the database

import { streamFileFromR2 } from "../s3Utils";
import {
  VoterFileRefusedError,
  parseVoterFileFromStream,
  type ParseResult,
} from "@voter-file-tool/voter-import-processor";
import { getMostRecentImportVersion } from "@voter-file-tool/shared-prisma";
import {
  VOTER_FILE_UPLOAD_PREFIX,
  compareImportVersions,
  isUploadKey,
  olderImportMessage,
  sameImportMessage,
  type ImportVersion,
  type ImportVersionWarningCode,
  type VoterFileLayoutId,
} from "@voter-file-tool/shared-validators";
import { JobRefusedError } from "../jobRefusedError";
import { prisma } from "../lib/prisma";

/**
 * Throws if the import is older than the latest one, or repeats it without the
 * user's confirmation. /api/generateReport checked this already, but another
 * import may have run while this one was queued. The other warnings don't
 * depend on that, so they aren't checked again.
 */
async function assertVersionStillCurrent(
  requested: ImportVersion,
  confirmedWarnings: ImportVersionWarningCode[],
): Promise<void> {
  const latest = await getMostRecentImportVersion(prisma);
  if (!latest) return;
  const order = compareImportVersions(requested, latest);
  if (order < 0) {
    throw new JobRefusedError(olderImportMessage(requested, latest));
  }
  if (order === 0 && !confirmedWarnings.includes("sameEntry")) {
    throw new JobRefusedError(sameImportMessage(requested));
  }
}

let previousImport: Promise<unknown> = Promise.resolve();

/**
 * Runs voter imports one at a time, though the queue runs two jobs at once. An
 * import counts as the latest only once it has saved voters, so two overlapping
 * ones could both pass the version check.
 */
export function processVoterImport(
  ...args: Parameters<typeof runVoterImport>
): Promise<ParseResult> {
  const run = previousImport.then(() => runVoterImport(...args));
  previousImport = run.catch(() => undefined);
  return run;
}

/**
 * Process voter import job
 * Streams the voter file from R2 and processes it using the shared processor
 */
async function runVoterImport(
  fileKey: string,
  year: number,
  recordEntryNumber: number,
  jobId: string,
  confirmedWarnings: ImportVersionWarningCode[],
  layout: VoterFileLayoutId,
): Promise<ParseResult> {
  console.log(`Starting voter import for job ${jobId}...`);
  console.log(`File: ${fileKey}, Year: ${year}, Entry: ${recordEntryNumber}, Layout: ${layout}`);

  try {
    if (!isUploadKey(fileKey, VOTER_FILE_UPLOAD_PREFIX)) {
      throw new Error("The import's file is not an uploaded voter file");
    }

    // Before parsing, which first deletes this entry's archive rows.
    await assertVersionStillCurrent(
      { year, recordEntryNumber },
      confirmedWarnings,
    );

    // Step 1: Stream file from R2 (memory-efficient, no buffering)
    console.log("Streaming voter file from R2...");
    const stream = await streamFileFromR2(fileKey);
    console.log("Stream obtained, beginning processing...");

    // Step 2: Process the file
    console.log("Processing voter file...");
    const result = await parseVoterFileFromStream(
      stream,
      year,
      recordEntryNumber,
      prisma,
      layout,
    );

    console.log("Import statistics:", result);

    console.log(`Voter import completed successfully for job ${jobId}`);
    return result;
  } catch (error) {
    console.error(`Error processing voter import for job ${jobId}:`, error);
    throw error instanceof VoterFileRefusedError
      ? new JobRefusedError(error.message)
      : error;
  }
}
