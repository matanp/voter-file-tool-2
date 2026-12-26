// Re-export all Prisma types and utilities
export type {
  // Enums
  EligibilityFlagReason,
  EligibilityFlagStatus,
  EmailStatus,
  JobStatus,
  PrivilegeLevel,
  ReportType,

  // Model types
  Account,
  Authenticator,
  CommitteeList,
  CommitteeMembership,
  CommitteeRequest,
  CommitteeUploadDiscrepancy,
  EligibilityFlag,
  DropdownLists,
  ElectionDate,
  EmailLog,
  Invite,
  OfficeName,
  PrivilegedUser,
  Report,
  Session,
  User,
  VerificationToken,
  VoterRecord,
  VoterRecordArchive,
  VoterValueAlias,
  VotingHistoryRecord,
} from '@prisma/client';

// Re-export PrismaClient class
export { PrismaClient } from '@prisma/client';

// Re-export Prisma namespace for input types, where clauses, and runtime
// utilities (e.g. `new Prisma.Decimal(...)`). Value export so both the type
// and the runtime namespace are available to consumers.
export { Prisma } from '@prisma/client';

// Re-export common Prisma utilities
export {
  PrismaClientKnownRequestError,
  PrismaClientUnknownRequestError,
  PrismaClientRustPanicError,
  PrismaClientInitializationError,
  PrismaClientValidationError,
  NotFoundError,
} from '@prisma/client/runtime/library';

export {
  getMostRecentImportVersion,
  isVoterPossiblyInactive,
  runBoeEligibilityFlagging,
  type MostRecentImportVersion,
  type BoeEligibilityFlaggingRunInput,
  type BoeEligibilityFlaggingRunResult,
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
  committeeResidencySearchFilter,
  findAssemblyDistrictMismatch,
  findCommitteeAssemblyDistrict,
  findCommitteeAssemblyDistricts,
  findResidencyMismatch,
  prepareCommitteeResidencyChecks,
  type AssemblyDistrictMismatch,
  type CommitteeAssemblyDistrictLookup,
  type CommitteeLted,
  type CommitteeResidencyCheck,
  type ResidencySearchField,
} from './committeeResidency';

export {
  computeDesignationWeight,
  DataIntegrityError,
  indexActiveMembershipsBySeat,
  type ComputeDesignationWeightInput,
  type DesignationMembershipInput,
  type DesignationSeatInput,
  type DesignationWeightContext,
  type DesignationWeightResult,
  type OccupantMembershipType,
  type SeatContribution,
} from './committeeDesignationWeight';
