import type {
  CommitteeList,
  CommitteeMembership,
  VoterRecord,
} from '@voter-file-tool/shared-prisma';
import { LEG_DISTRICT_SENTINEL } from './constants';

export type CommitteeWithMembers = CommitteeList & {
  memberships?: (CommitteeMembership & { voterRecord: VoterRecord })[];
};

/**
 * Converts undefined values to sentinel values for database storage.
 *
 * @param legDistrict - The legislative district (optional)
 * @returns The legDistrict value or LEG_DISTRICT_SENTINEL if undefined
 */
export const toDbSentinelValue = (legDistrict?: string | number): number => {
  if (legDistrict === undefined) return LEG_DISTRICT_SENTINEL;
  if (typeof legDistrict === 'number') {
    if (!Number.isInteger(legDistrict)) {
      throw new Error(`Invalid legDistrict: "${legDistrict}"`);
    }
    return legDistrict;
  }
  const trimmed = legDistrict.trim();
  if (trimmed === '') return LEG_DISTRICT_SENTINEL;
  const n = Number(trimmed);
  if (!Number.isInteger(n)) {
    throw new Error(`Invalid legDistrict: "${legDistrict}"`);
  }
  return n;
};
