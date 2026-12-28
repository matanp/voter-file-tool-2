export type {
  CommitteeList,
  CommitteeMembership,
  ReportType,
  VoterRecord,
} from '@prisma/client';

// Re-export Prisma namespace for input types, where clauses, and runtime
// utilities (e.g. `new Prisma.Decimal(...)`). Value export so both the type
// and the runtime namespace are available to consumers.
export { Prisma } from '@prisma/client';

export {
  getMostRecentImportVersion,
  isVoterPossiblyInactive,
  runBoeEligibilityFlagging,
} from './boeEligibilityFlagging';

export {
  claimEmailLog,
  EMAIL_MAX_ATTEMPTS,
  failSpentEmailLogs,
  type ClaimedEmailLog,
} from './emailOutbox';

export { NoActiveTermError } from './noActiveTermError';

export {
  normalizeEligibilityText,
  isPartyMismatch,
} from './eligibilityPredicates';

export {
  findCommitteeAssemblyDistrict,
  findResidencyMismatch,
} from './committeeResidency';

export {
  computeDesignationWeight,
  DataIntegrityError,
  indexActiveMembershipsBySeat,
  type DesignationWeightResult,
  type SeatContribution,
} from './committeeDesignationWeight';
