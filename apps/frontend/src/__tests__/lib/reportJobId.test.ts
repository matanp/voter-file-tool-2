import {
  generateReportSchema,
  reportCompleteWebhookPayloadSchema,
} from "@voter-file-tool/shared-validators";
import { parseReportJobId, reportJobId } from "~/lib/reportJobId";
import { savedReportOptions } from "~/lib/reportOptions";

// The report server's copy of the schema refuses a job id that isn't a cuid.
const REPORT_ID = "cjld2cjxh0000qzrmn831i7rn";

describe("reportJobId", () => {
  it("is the report's own id the first time", () => {
    expect(reportJobId({ id: REPORT_ID, attempt: 1 })).toBe(REPORT_ID);
  });

  it.each([1, 2, 3, 10, 1234])(
    "survives the trip for attempt %s",
    (attempt) => {
      const jobId = reportJobId({ id: REPORT_ID, attempt });
      expect(
        reportCompleteWebhookPayloadSchema.safeParse({ success: true, jobId })
          .success,
      ).toBe(true);
      expect(parseReportJobId(jobId)).toEqual({ id: REPORT_ID, attempt });
    },
  );
});

describe("savedReportOptions", () => {
  const scope = { name: "R", format: "pdf", scope: "countywide" };

  it.each([
    { ...scope, type: "committeeRoster", includeFields: ["email"] },
    { ...scope, type: "signInSheet", meetingName: "  " },
    { ...scope, type: "designationWeightSummary" },
    { ...scope, type: "vacancyReport" },
    {
      ...scope,
      type: "changesReport",
      dateFrom: "2026-01-01",
      dateTo: "2026-02-01",
    },
    { ...scope, type: "petitionOutcomesReport" },
  ])("reads back what was saved for $type", (request) => {
    const checked = generateReportSchema.parse(request);
    const stored = JSON.parse(JSON.stringify(checked)) as typeof checked;
    expect(savedReportOptions(stored)).toEqual(checked);
  });

  it.each([
    ["nothing saved", null],
    [
      "options that no longer pass",
      { ...scope, type: "vacancyReport", format: "csv" },
    ],
    ["a type that can't be rerun", { type: "ldCommittees", format: "pdf" }],
  ])("is null for %s", (_name, options) => {
    expect(savedReportOptions(options)).toBeNull();
  });
});
