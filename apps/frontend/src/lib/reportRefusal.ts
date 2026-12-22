import { JobStatus, type Prisma } from "@prisma/client";

const REFUSED = "job_refused";

/** The `Report.metadata` of a report whose job the report server refused. */
export function refusalMetadata(refusal: string): Prisma.InputJsonObject {
  return { failureReason: REFUSED, refusal };
}

export function reportRefusal(report: {
  status: JobStatus;
  metadata: Prisma.JsonValue;
}): string | null {
  const { status, metadata } = report;
  if (
    status !== JobStatus.FAILED ||
    metadata === null ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    metadata.failureReason !== REFUSED
  ) {
    return null;
  }
  return typeof metadata.refusal === "string" ? metadata.refusal : null;
}
