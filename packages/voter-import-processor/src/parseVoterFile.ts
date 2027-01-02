// Core voter file parsing logic

import type { Readable } from "stream";
import { pipeline } from "stream/promises";
import { createReadStream } from "fs";
import csv from "csv-parser";
import type { PrismaClient, Prisma } from "@prisma/client";
import {
  VOTER_FILE_LAYOUTS,
  layoutCountyRefusal,
  type VoterFileLayoutId,
} from "@voter-file-tool/shared-validators";
import { voterFileLayouts } from "./layouts";
import type { ParseResult } from "./types";
import { VoterFileRefusedError } from "./voterFileRefusedError";
import { transformVoterRecord, bulkSaveVoterRecords } from "./voterRecordProcessor";
import {
  processRecordForDropdownLists,
  bulkSaveDropdownLists,
  clearDropdownLists,
} from "./dropdownListProcessor";

const PRINT_COUNT = 100000;
const BUFFER_SIZE = 5000; // Reduced from 25000 for lower memory usage

/**
 * Clean up existing records from the database for a specific year and entry number
 */
async function cleanupDB(
  year: number,
  recordEntryNumber: number,
  prisma: PrismaClient,
) {
  const deletedRecords = await prisma.voterRecordArchive.deleteMany({
    where: {
      recordEntryYear: year,
      recordEntryNumber,
    },
  });

  return deletedRecords.count;
}

/**
 * Parse voter file from a file path (for local file system access)
 */
export async function parseVoterFileFromPath(
  filePath: string,
  year: number,
  recordEntryNumber: number,
  prisma: PrismaClient,
  layoutId: VoterFileLayoutId,
): Promise<ParseResult> {
  const stream = createReadStream(filePath);
  return parseVoterFileFromStream(
    stream,
    year,
    recordEntryNumber,
    prisma,
    layoutId,
  );
}

/**
 * Imports a voter file from a stream. Nothing is written until the county, the header or column
 * count, and the first `BUFFER_SIZE` rows have been checked. A later row that doesn't fit stops
 * the import, with only the full batches before it saved.
 */
export async function parseVoterFileFromStream(
  stream: Readable,
  year: number,
  recordEntryNumber: number,
  prisma: PrismaClient,
  layoutId: VoterFileLayoutId,
): Promise<ParseResult> {
  const countyRefusal = layoutCountyRefusal(layoutId);
  if (countyRefusal) {
    stream.destroy();
    throw new VoterFileRefusedError(countyRefusal);
  }
  const layout = voterFileLayouts[layoutId];

  // Without headers, each row's keys are its column numbers. Headers would merge columns that
  // share a name.
  const parser = csv({ headers: false });
  // A download that breaks off makes the loop below throw, once the batch being saved is done.
  pipeline(stream, parser).catch(() => undefined);

  // Clear dropdown lists for fresh start
  clearDropdownLists();

  // Statistics tracking
  let count = 0;
  let totalCreated = 0;
  let totalUpdated = 0;
  const changedValues: Record<string, number> = {};
  const noteChange = (what: string) => {
    changedValues[what] = (changedValues[what] ?? 0) + 1;
  };

  // Buffer for batch processing
  let recordBuffer: Prisma.VoterRecordArchiveCreateManyInput[] = [];
  let writing = false;
  let savedCount = 0;

  const saveBuffer = async () => {
    if (!writing) {
      writing = true;
      const archive = await cleanupDB(year, recordEntryNumber, prisma);
      console.log("Deleted", archive, "archives");
    }
    const stats = await bulkSaveVoterRecords(recordBuffer, prisma);
    totalCreated += stats.created;
    totalUpdated += stats.updated;
    savedCount += recordBuffer.length;
    recordBuffer = [];
  };

  const refuse = (problem: string) =>
    new VoterFileRefusedError(
      `The file doesn't fit the layout "${VOTER_FILE_LAYOUTS[layoutId].name}". ${problem} ` +
        (writing
          ? `The import stopped there. The first ${savedCount.toLocaleString("en-US")} voters are already saved, and the rest aren't. To finish, correct only that row and import the file again under the same number. Give a new file from the county the next number.`
          : "Nothing was imported."),
    );

  let rowNumber = 0;
  let columnCount: number | null = null;
  for await (const row of parser as AsyncIterable<Record<string, string>>) {
    const cells = Object.values(row);
    rowNumber++;

    // A blank line arrives as a row with no cells, and a spreadsheet saves an empty row as
    // commas alone. Both still count toward the row numbers in refusals.
    if (cells.every((cell) => cell.trim() === "")) continue;
    if (columnCount === null) {
      const problem = layout.firstLineRefusal(cells);
      if (problem) throw refuse(problem);
      columnCount = cells.length;
      if (layout.hasHeader) continue;
    }
    if (cells.length !== columnCount) {
      throw refuse(
        `Row ${rowNumber} has ${cells.length} columns, and the first row has ${columnCount}.`,
      );
    }

    try {
      const record = layout.readRow(cells, noteChange);
      recordBuffer.push(transformVoterRecord(record, year, recordEntryNumber));
      if (record.city) {
        processRecordForDropdownLists(record);
      }
    } catch (error) {
      throw error instanceof VoterFileRefusedError
        ? refuse(`Row ${rowNumber}: ${error.message}`)
        : error;
    }

    count++;
    if (count % PRINT_COUNT === 0) {
      console.log("Processed", count, "records");
    }
    if (recordBuffer.length >= BUFFER_SIZE) {
      await saveBuffer();
    }
  }

  if (count === 0) throw refuse("It has no voters.");
  console.log("Parsing complete, saving remaining records...");
  if (recordBuffer.length > 0) await saveBuffer();

  // Save dropdown lists
  await bulkSaveDropdownLists(prisma);

  const result: ParseResult = {
    recordsProcessed: count,
    recordsCreated: totalCreated,
    recordsUpdated: totalUpdated,
    dropdownsUpdated: true,
    changedValues,
  };

  console.log("Import complete:", result);
  return result;
}
