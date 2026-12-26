/**
 * Every route that takes a Calendar Date from a person refuses a day that doesn't exist, with a
 * message on the field, and saves nothing.
 */
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { PrivilegeLevel } from "@prisma/client";
import type { NextRequest } from "next/server";
import { POST as createElectionDate } from "~/app/api/admin/electionDates/route";
import { POST as createElectionDates } from "~/app/api/admin/electionDates/bulk/route";
import { POST as createMeeting } from "~/app/api/admin/meetings/route";
import { POST as recordPetitionOutcome } from "~/app/api/admin/petition-outcomes/record/route";
import { POST as createTerm } from "~/app/api/admin/terms/route";
import { PUT as updateTerm } from "~/app/api/admin/terms/[id]/route";
import { POST as reportExit } from "~/app/api/committee/exitReport/route";
import { POST as removeMember } from "~/app/api/committee/remove/route";
import { POST as requestAdd } from "~/app/api/committee/requestAdd/route";
import { POST as generateReport } from "~/app/api/generateReport/route";
import {
  createMockRequest,
  createMockSession,
  parseJsonResponse,
} from "../utils/testUtils";
import { mockAuthSession, prismaMock } from "../utils/mocks";

type Handler = (req: NextRequest) => Promise<Response>;
type Case = {
  name: string;
  handler: Handler;
  body: (day: string) => Record<string, unknown>;
  /** The top-level field the message is under. */
  field: string;
};

const member = {
  cityTown: "Test City",
  legDistrict: 1,
  electionDistrict: 1,
  memberId: "TEST123456",
};
const resignation = (day: string) => ({
  kind: "RESIGNATION",
  resignationDateReceived: day,
  resignationMethod: "EMAIL",
});
const scoped = { name: "Report", format: "pdf", scope: "countywide" };
const editTerm: Handler = (req) =>
  updateTerm(req, { params: Promise.resolve({ id: "term-1" }) });

const CASES: Case[] = [
  {
    name: "a new term's start",
    handler: createTerm,
    body: (day) => ({ label: "Term", startDate: day, endDate: "2028-12-31" }),
    field: "startDate",
  },
  {
    name: "a new term's end",
    handler: createTerm,
    body: (day) => ({ label: "Term", startDate: "2025-01-01", endDate: day }),
    field: "endDate",
  },
  {
    name: "an edited term's start",
    handler: editTerm,
    body: (day) => ({ label: "Term", startDate: day, endDate: "2028-12-31" }),
    field: "startDate",
  },
  {
    name: "an edited term's end",
    handler: editTerm,
    body: (day) => ({ label: "Term", startDate: "2025-01-01", endDate: day }),
    field: "endDate",
  },
  {
    name: "a meeting",
    handler: createMeeting,
    body: (day) => ({ meetingDate: day }),
    field: "meetingDate",
  },
  {
    name: "an election",
    handler: createElectionDate,
    body: (day) => ({ date: day }),
    field: "date",
  },
  {
    name: "pasted elections",
    handler: createElectionDates,
    body: (day) => ({ dates: ["2026-11-03", day] }),
    field: "dates",
  },
  {
    name: "a petition's primary",
    handler: recordPetitionOutcome,
    body: (day) => ({
      committeeListId: 1,
      seatNumber: 1,
      primaryDate: day,
      candidates: [{ voterRecordId: "V1", outcome: "UNOPPOSED" }],
    }),
    field: "primaryDate",
  },
  {
    name: "an Admin's resignation",
    handler: removeMember,
    body: (day) => ({
      ...member,
      action: "RESIGN",
      resignationDateReceived: day,
      resignationMethod: "EMAIL",
    }),
    field: "resignationDateReceived",
  },
  {
    name: "a Leader's exit report",
    handler: reportExit,
    body: (day) => ({ ...member, ...resignation(day) }),
    field: "resignationDateReceived",
  },
  {
    name: "a replacement's exit report",
    handler: requestAdd,
    body: (day) => ({
      cityTown: "Test City",
      legDistrict: 1,
      electionDistrict: 1,
      addMemberId: "V2",
      removeMemberId: "TEST123456",
      requestNotes: "",
      exitReport: resignation(day),
    }),
    field: "exitReport",
  },
  {
    name: "a petition PDF's election",
    handler: generateReport,
    body: (day) => ({
      type: "designatedPetition",
      format: "pdf",
      payload: {
        candidates: [{ name: "A", office: "B", address: "C" }],
        vacancyAppointments: [{ name: "D", address: "E" }],
        party: "Democratic",
        electionDate: day,
        numPages: 1,
      },
    }),
    field: "payload",
  },
  {
    name: "a sign-in sheet's meeting",
    handler: generateReport,
    body: (day) => ({ ...scoped, type: "signInSheet", meetingDate: day }),
    field: "meetingDate",
  },
  {
    name: "a Changes report's start",
    handler: generateReport,
    body: (day) => ({
      ...scoped,
      type: "changesReport",
      dateFrom: day,
      dateTo: "2026-12-31",
    }),
    field: "dateFrom",
  },
  {
    name: "a Changes report's end",
    handler: generateReport,
    body: (day) => ({
      ...scoped,
      type: "changesReport",
      dateFrom: "2026-01-01",
      dateTo: day,
    }),
    field: "dateTo",
  },
];

describe.each(CASES)("$name", ({ handler, body, field }) => {
  /** The field's messages in the 422, or undefined for any other reply. */
  const refusal = async (day: string) => {
    const response = await handler(createMockRequest(body(day)));
    if (response.status !== 422) return undefined;
    const { fieldErrors } = await parseJsonResponse<{
      fieldErrors?: Record<string, string[]>;
    }>(response);
    return fieldErrors?.[field];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
  });

  it("refuses 31 February", async () => {
    expect(await refusal("2026-02-31")).toEqual([
      expect.stringMatching(/^use (a real date|2026-11-03)/i),
    ]);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a year outside 2000 to 2100", async () => {
    for (const day of ["1999-12-31", "2101-01-01"]) {
      expect(await refusal(day)).toEqual(["Use a year from 2000 to 2100"]);
    }
  });

  it("accepts a real day", async () => {
    expect(await refusal("2026-02-28")).toBeUndefined();
  });
});
