/**
 * The Admin requests page (`/committees/requests`): what it reads from a
 * submission's stored details, and the order of the committee groups. The rows
 * themselves are covered by RequestsPageRows.test.tsx.
 */
import { render, screen, within } from "@testing-library/react";
import {
  type CommitteeList,
  type CommitteeMembership,
  type Prisma,
  PrivilegeLevel,
} from "@prisma/client";

import CommitteeRequests from "~/app/committees/requests/page";
import { mockAuthSession, prismaMock } from "../../utils/mocks";
import {
  createMockCommitteeListRow,
  createMockCommitteeTerm,
  createMockSession,
  selectedRow,
} from "../../utils/testUtils";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}));

type SubmissionRow = Pick<
  CommitteeMembership,
  "id" | "committeeListId" | "submissionMetadata" | "seatNumber" | "submittedAt"
> & {
  committeeList: CommitteeList;
  voterRecord: {
    firstName: string;
    middleInitial: null;
    lastName: string;
    suffixName: null;
  };
  replacedMember: null;
};

function submission(
  lastName: string,
  committeeListId: number,
  submissionMetadata: Prisma.JsonValue,
): SubmissionRow {
  return {
    id: `m-${lastName}`,
    committeeListId,
    submissionMetadata,
    seatNumber: null,
    submittedAt: new Date("2026-11-18T15:00:00.000Z"),
    committeeList: createMockCommitteeListRow({
      id: committeeListId,
      cityTown: "GREECE",
      electionDistrict: committeeListId,
    }),
    voterRecord: {
      firstName: "Alex",
      middleInitial: null,
      lastName,
      suffixName: null,
    },
    replacedMember: null,
  };
}

async function renderPage(submissions: SubmissionRow[]) {
  mockAuthSession(
    createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
  );
  prismaMock.committeeTerm.findFirst.mockResolvedValue(createMockCommitteeTerm());
  prismaMock.committeeMembership.findMany
    .mockResolvedValueOnce(submissions.map((row) => selectedRow<SubmissionRow>(row)))
    .mockResolvedValueOnce([]);
  render(await CommitteeRequests({}));
}

const row = (name: string) => screen.getByRole("listitem", { name });

describe("a submission's stored details", () => {
  it("shows the notes and the eligibility warnings", async () => {
    await renderPage([
      submission("Sample", 7, {
        requestNotes: "Recommended by the district leader",
        eligibilityWarnings: [
          { code: "PARTY_MISMATCH", message: "Party does not match" },
        ],
      }),
    ]);

    expect(row("Alex Sample")).toHaveTextContent(
      "Recommended by the district leader",
    );
    expect(within(row("Alex Sample")).getByRole("note")).toHaveTextContent(
      "Party does not match",
    );
  });

  it.each<[string, Prisma.JsonValue]>([
    ["missing", null],
    ["empty", {}],
    ["a string", "Recommended"],
    ["a list", [{ requestNotes: "Recommended" }]],
    ["fields of the wrong type", { requestNotes: 5, eligibilityWarnings: "none" }],
    ["an empty note and no warnings", { requestNotes: "", eligibilityWarnings: [] }],
  ])("shows the plain row when they are %s", async (_label, metadata) => {
    await renderPage([submission("Sample", 7, metadata)]);

    // Only the summary line: no details block under it.
    expect(row("Alex Sample").children).toHaveLength(1);
  });

  it("keeps a readable field beside a malformed one", async () => {
    await renderPage([
      submission("Notes", 7, { requestNotes: "Good fit", eligibilityWarnings: 1 }),
      submission("Warned", 7, {
        requestNotes: null,
        eligibilityWarnings: [{ code: "PARTY_MISMATCH" }],
      }),
    ]);

    expect(row("Alex Notes")).toHaveTextContent("Good fit");
    expect(within(row("Alex Notes")).queryByRole("note")).toBeNull();
    expect(within(row("Alex Warned")).getByRole("note")).toHaveTextContent(
      "PARTY_MISMATCH",
    );
  });
});

it("orders the committees by id as a number, each with all its submissions", async () => {
  await renderPage([
    submission("First", 10, null),
    submission("Second", 9, null),
    submission("Third", 100, null),
    submission("Fourth", 9, null),
  ]);

  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(headings.map((h) => h.textContent)).toEqual([
    "GREECE, 92 pending",
    "GREECE, 101 pending",
    "GREECE, 1001 pending",
  ]);
  expect(headings.map((h) => h.id)).toEqual([
    "committee-9-heading",
    "committee-10-heading",
    "committee-100-heading",
  ]);
  expect(
    screen.getByText("3 committees · 4 submissions · 0 reported exits"),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: /^GREECE, 9\b/ }))
      .getAllByRole("listitem"),
  ).toHaveLength(2);
});
