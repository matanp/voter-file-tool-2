/**
 * A committee named by its composite key, and how it is labelled. Shared by the
 * committees workspace (action drawer) and record search (membership badge).
 */

/**
 * The committee an action targets or a voter sits on: `committeeListId` plus
 * the composite key the mutation endpoints use (plan §3.11, §8).
 */
export type CommitteeRef = {
  committeeListId: number;
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

export {
  committeeLabel,
  committeeLabelParts,
  hasLegDistrict,
} from "@voter-file-tool/shared-validators";
