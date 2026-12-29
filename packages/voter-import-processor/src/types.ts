// Types for voter import processing

import type { Prisma } from "@prisma/client";

/**
 * Result statistics from parsing a voter file
 */
export interface ParseResult {
  recordsProcessed: number;
  recordsCreated: number;
  recordsUpdated: number;
  dropdownsUpdated: boolean;
}

/**
 * VoterRecordArchive with all fields as strings (pre-processing)
 */
export type VoterRecordArchiveStrings = {
  [K in keyof Prisma.VoterRecordArchiveCreateManyInput]: string | null;
};
