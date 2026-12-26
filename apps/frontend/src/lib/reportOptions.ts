import type { Prisma } from "@prisma/client";
import {
  generateReportSchema,
  isScopedReportData,
  type ScopedReportData,
} from "@voter-file-tool/shared-validators";

/**
 * A report's saved options, or null when it can't be rerun: none were saved,
 * or they no longer pass the request schema.
 */
export function savedReportOptions(
  options: Prisma.JsonValue,
): ScopedReportData | null {
  const parsed = generateReportSchema.safeParse(options);
  return parsed.success && isScopedReportData(parsed.data) ? parsed.data : null;
}
