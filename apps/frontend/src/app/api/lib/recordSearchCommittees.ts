/**
 * Committees for record search results: the one each voter is a member of
 * (ticket 08), the ones they have a pending submission for (ui-makeover/21) and
 * the one for the ED they live in (ui-makeover/09), with its open seats.
 *
 * Record search is open to ReadAccess, but a voter's committee seat is roster
 * data: only someone who could see that committee's roster may learn it. The
 * scope comes from the caller's real session role (never `actingPrivilege`):
 *
 * - Admin / Developer: every committee.
 * - Leader: committees in their active-term assignments (a null LD covers
 *   the whole town); none when they have no assignments.
 * - RequestAccess / ReadAccess: no lookup at all.
 *
 * Only the active term counts. A voter holds at most one ACTIVE membership in it
 * (partial unique index), but may be SUBMITTED to several committees.
 *
 * The home committee follows the same scope, because it becomes a link into the
 * committees workspace, which refuses a Leader anything outside it.
 *
 * Developer acting-as never reaches this code: `actingPrivilege` is client
 * state (GlobalContext/localStorage) and no request carries it, so a Developer
 * acting as ReadAccess still gets every committee here and the page hides the
 * badge. The reverse holds too: a Developer acting as Leader gets every
 * committee (their real scope), not the narrower set a real Leader would see.
 */
import { PrivilegeLevel, type Prisma, type VoterRecord } from "@prisma/client";
import type { SessionWithUser } from "~/app/api/lib/withPrivilege";
import prisma from "~/lib/prisma";
import {
  ACTIVE_MEMBERSHIP_STATUS,
  PENDING_MEMBERSHIP_STATUS,
  buildJurisdictionWhere,
  findActiveTerm,
  getGovernanceConfig,
  getUserJurisdictions,
} from "~/app/api/lib/committeeValidation";
import { normalizeTownCode, parseDistrictValue } from "~/lib/lted/digitParsing";
import { lookupCityTown } from "~/lib/lted/monroeTownCodes";
import { hasPrivilegeFor } from "~/lib/utils";
import type {
  RecordSearchCommittee,
  RecordSearchCommittees,
} from "~/lib/recordSearch";

const COMMITTEE_REF_SELECT = {
  id: true,
  cityTown: true,
  legDistrict: true,
  electionDistrict: true,
} satisfies Prisma.CommitteeListSelect;

/** What the lookup reads from each membership. */
export const RECORD_SEARCH_MEMBERSHIP_SELECT = {
  voterRecordId: true,
  status: true,
  committeeList: { select: COMMITTEE_REF_SELECT },
} satisfies Prisma.CommitteeMembershipSelect;

type CommitteeKey = Pick<
  RecordSearchCommittee,
  "cityTown" | "legDistrict" | "electionDistrict"
>;

/** A voter record's fields that say which ED it is in. */
export type VoterEdFields = Pick<
  VoterRecord,
  "VRCNUM" | "townCode" | "L_T" | "electionDistrict"
>;

/**
 * A home committee, with its ACTIVE members in the term: the count
 * `isCommitteeAtCapacity` compares with the seat limit.
 */
export const homeCommitteeSelect = (termId: string) =>
  ({
    ...COMMITTEE_REF_SELECT,
    _count: {
      select: {
        memberships: { where: { termId, status: ACTIVE_MEMBERSHIP_STATUS } },
      },
    },
  }) satisfies Prisma.CommitteeListSelect;

const keyString = (k: CommitteeKey) =>
  `${k.cityTown}|${k.legDistrict}|${k.electionDistrict}`;

/**
 * The committee key for the ED a voter lives in, or null when the record
 * doesn't say. The committee's LD is the BOE file's `L_T`, not
 * `countyLegDistrict`, and its town is `townCode`, not the postal `city`
 * (see `findMissingCommittees`).
 */
export function voterCommitteeKey(
  voter: Omit<VoterEdFields, "VRCNUM">,
): CommitteeKey | null {
  const townCode = normalizeTownCode(voter.townCode);
  const cityTown = townCode ? lookupCityTown(townCode, "strict") : null;
  const legDistrict = parseDistrictValue(voter.L_T);
  const { electionDistrict } = voter;
  if (!cityTown || legDistrict === null || electionDistrict === null) {
    return null;
  }
  return { cityTown, legDistrict, electionDistrict };
}

/**
 * The active-term committees the caller may see, as a filter; null when they
 * may see none. Leader and up only: `getUserJurisdictions` doesn't check the
 * role, it returns whatever jurisdiction rows exist, so a ReadAccess user left
 * with rows from when they were a Leader would otherwise get committees.
 */
async function visibleCommittees(
  user: Pick<SessionWithUser["user"], "id" | "privilegeLevel">,
): Promise<{ termId: string; where: Prisma.CommitteeListWhereInput } | null> {
  const { privilegeLevel } = user;
  if (
    privilegeLevel === undefined ||
    !hasPrivilegeFor(privilegeLevel, PrivilegeLevel.Leader)
  ) {
    return null;
  }
  const term = await findActiveTerm();
  if (!term) return null;

  const jurisdictions = await getUserJurisdictions(
    user.id,
    term.id,
    privilegeLevel,
  );
  if (jurisdictions === null) return { termId: term.id, where: {} };
  if (jurisdictions.length === 0) return null;
  return { termId: term.id, where: buildJurisdictionWhere(jurisdictions) };
}

const toRef = ({
  id,
  cityTown,
  legDistrict,
  electionDistrict,
}: CommitteeKey & { id: number }): RecordSearchCommittee => ({
  committeeListId: id,
  cityTown,
  legDistrict,
  electionDistrict,
});

/**
 * Each voter's committees, keyed by VRCNUM and limited to committees the
 * caller may see: the one they are an ACTIVE member of, those they are SUBMITTED
 * to, and the one for their ED. Voters with none are absent. Returns an empty map for a caller who may
 * see no committees, or when there is no active term.
 */
export async function committeesForRecords(
  voters: VoterEdFields[],
  user: Pick<SessionWithUser["user"], "id" | "privilegeLevel">,
): Promise<Map<string, RecordSearchCommittees>> {
  const result = new Map<string, RecordSearchCommittees>();
  if (voters.length === 0) return result;
  const scope = await visibleCommittees(user);
  if (!scope) return result;

  const homeKeys = new Map<string, CommitteeKey>();
  for (const voter of voters) {
    const key = voterCommitteeKey(voter);
    if (key) homeKeys.set(keyString(key), key);
  }

  const [memberships, homes] = await Promise.all([
    prisma.committeeMembership.findMany({
      where: {
        voterRecordId: { in: voters.map((v) => v.VRCNUM) },
        termId: scope.termId,
        status: { in: [ACTIVE_MEMBERSHIP_STATUS, PENDING_MEMBERSHIP_STATUS] },
        committeeList: { termId: scope.termId, ...scope.where },
      },
      select: RECORD_SEARCH_MEMBERSHIP_SELECT,
      orderBy: { submittedAt: "asc" },
    }),
    homeKeys.size > 0
      ? prisma.committeeList.findMany({
          where: {
            termId: scope.termId,
            AND: [scope.where, { OR: [...homeKeys.values()] }],
          },
          select: homeCommitteeSelect(scope.termId),
        })
      : [],
  ]);
  const maxSeats =
    homes.length > 0 ? (await getGovernanceConfig()).maxSeatsPerLted : 0;

  const activeByVoter = new Map<string, RecordSearchCommittee>();
  const pendingByVoter = new Map<string, RecordSearchCommittee[]>();
  for (const { voterRecordId, status, committeeList } of memberships) {
    const ref = toRef(committeeList);
    if (status === ACTIVE_MEMBERSHIP_STATUS) {
      activeByVoter.set(voterRecordId, ref);
    } else {
      const pending = pendingByVoter.get(voterRecordId) ?? [];
      pendingByVoter.set(voterRecordId, [...pending, ref]);
    }
  }
  const homeByKey = new Map(
    homes.map((c) => [
      keyString(c),
      {
        ...toRef(c),
        openSeats: Math.max(0, maxSeats - c._count.memberships),
      },
    ]),
  );
  for (const voter of voters) {
    const key = voterCommitteeKey(voter);
    const activeCommittee = activeByVoter.get(voter.VRCNUM);
    const pendingCommittees = pendingByVoter.get(voter.VRCNUM);
    const homeCommittee = key ? homeByKey.get(keyString(key)) : undefined;
    if (activeCommittee ?? pendingCommittees ?? homeCommittee) {
      result.set(voter.VRCNUM, {
        ...(activeCommittee ? { activeCommittee } : {}),
        ...(pendingCommittees ? { pendingCommittees } : {}),
        ...(homeCommittee ? { homeCommittee } : {}),
      });
    }
  }
  return result;
}
