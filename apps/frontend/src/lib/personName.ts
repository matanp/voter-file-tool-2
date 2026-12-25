/**
 * How a voter is named across the app. Framework-free: server pages, API
 * helpers and client components all import it.
 */
import type { Prisma } from "@prisma/client";
import {
  formatVoterName,
  type VoterNameParts,
} from "@voter-file-tool/shared-validators";

/** The voter-record columns `personName` needs, plus the VRCNUM fallback. */
export const VOTER_NAME_SELECT = {
  VRCNUM: true,
  firstName: true,
  middleInitial: true,
  lastName: true,
  suffixName: true,
} satisfies Prisma.VoterRecordSelect;

/** "Jane Q Doe Jr", or `fallback` when every part is blank. */
export function personName(person: VoterNameParts, fallback = ""): string {
  return formatVoterName(person) || fallback;
}
