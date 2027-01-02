import { ReportType } from "@prisma/client";
import { type VoterImportMetadata } from "@voter-file-tool/shared-validators";

// Type guard for voter import metadata
export function isVoterImportMetadata(
  metadata: unknown,
  reportType: ReportType,
): metadata is VoterImportMetadata {
  return (
    reportType === ReportType.VoterImport &&
    metadata !== null &&
    typeof metadata === "object" &&
    "recordsProcessed" in metadata &&
    typeof (metadata as Record<string, unknown>).recordsProcessed ===
      "number" &&
    "recordsCreated" in metadata &&
    typeof (metadata as Record<string, unknown>).recordsCreated === "number" &&
    "recordsUpdated" in metadata &&
    typeof (metadata as Record<string, unknown>).recordsUpdated === "number" &&
    "dropdownsUpdated" in metadata &&
    typeof (metadata as Record<string, unknown>).dropdownsUpdated === "boolean"
  );
}

// Re-export for convenience
export type { VoterImportMetadata };
