import {
  MAX_RECORDS_FOR_EXPORT,
  applyValueAliases,
  buildPrismaWhereClause,
  normalizeSearchQuery,
  type SearchQueryField,
} from '@voter-file-tool/shared-validators';
import { prisma } from './prisma';

/** The voters a search matches, at most `MAX_RECORDS_FOR_EXPORT` of them. */
export async function fetchVoterRecords(searchQuery: SearchQueryField[]) {
  try {
    const expanded = await applyValueAliases(
      prisma,
      normalizeSearchQuery(searchQuery)
    );
    const whereClause = buildPrismaWhereClause(expanded);

    // First check the count to warn about large datasets
    const count = await prisma.voterRecord.count({
      where: whereClause,
    });

    if (count > MAX_RECORDS_FOR_EXPORT) {
      console.warn(
        `Query would return ${count} records, limiting to ${MAX_RECORDS_FOR_EXPORT}`
      );
    }

    const records = await prisma.voterRecord.findMany({
      where: whereClause,
      take: MAX_RECORDS_FOR_EXPORT,
    });

    return records;
  } catch (error) {
    console.error('Error fetching voter records:', error);
    throw new Error(
      `Failed to fetch voter records: ${error instanceof Error ? error.message : 'Unknown error'}`,
      { cause: error }
    );
  }
}
