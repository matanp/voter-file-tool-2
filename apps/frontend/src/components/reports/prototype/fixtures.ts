// PROTOTYPE - throwaway. Made-up reports for /reports?proto=…
import { ReportType } from "@prisma/client";
import type { HubReport } from "~/lib/reportsHub";

export const SCENARIOS = ["busy", "few", "new", "long"] as const;
export type Scenario = (typeof SCENARIOS)[number];

let n = 0;
function make(p: Partial<HubReport> & { ago: number }): HubReport {
  const { ago, ...rest } = p;
  return {
    id: `p${++n}`,
    title: "Committee Roster - November 21, 2026",
    reportType: ReportType.CommitteeReport,
    status: "COMPLETED",
    fileType: "PDF",
    fileSize: 54_000 + n * 31_000,
    hasFile: true,
    public: false,
    mine: true,
    author: null,
    requestedAt: new Date(Date.now() - ago * 60_000).toISOString(),
    importStats: null,
    ...rest,
  };
}
const DAY = 1440;

export function fixtures(s: Scenario): HubReport[] {
  n = 0;
  if (s === "new") return [];
  const few = [
    make({ ago: 12, title: "Committee Roster - December 20, 2026", fileType: "XLSX" }),
    make({ ago: DAY + 30, title: "aaaa" }),
    make({ ago: 29 * DAY, title: "Sign-in Sheet - November 21, 2026", reportType: ReportType.SignInSheet }),
  ];
  if (s === "few") return few;
  if (s === "long")
    return [
      make({ ago: 5, title: "Gates and Brighton committee roster for the December meeting with phone numbers and vacancies, second draft after corrections", public: true }),
      make({ ago: 50, title: null, reportType: ReportType.VacancyReport }),
      make({ ago: 400 * DAY, title: "Old roster" }),
      make({ ago: 3 * DAY, mine: false, public: true, author: "Alexandra Placeholder-Testperson", title: "Countywide designation weights, all legislative districts", reportType: ReportType.DesignationWeightSummary }),
    ];
  return [
    make({ ago: 1, status: "PROCESSING", hasFile: false, fileType: null, fileSize: null, title: "Vacancy Report - December 20, 2026", reportType: ReportType.VacancyReport }),
    make({ ago: 40, status: "FAILED", hasFile: false, fileType: null, fileSize: null, title: "Sign-in Sheet - December 20, 2026", reportType: ReportType.SignInSheet }),
    ...few,
    make({ ago: 29 * DAY + 14 }),
    make({ ago: 29 * DAY + 95 }),
    make({ ago: 29 * DAY + 300 }),
    make({ ago: 30 * DAY, title: "Changes Report - November 20, 2026", reportType: ReportType.ChangesReport, public: true }),
    make({ ago: 31 * DAY, mine: false, public: true, author: "Sam Placeholder", title: "Weights for the November meeting", reportType: ReportType.DesignationWeightSummary, fileType: "XLSX" }),
    ...Array.from({ length: 8 }, (_, i) => make({ ago: (33 + i * 3) * DAY })),
  ];
}
