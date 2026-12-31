import { calendarDateSchema } from "@voter-file-tool/shared-validators";
import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { CommitteeTermResponse } from "~/lib/committeeTerm";
import { TermsManagement } from "~/app/admin/terms/TermsManagement";
import { MissingCommittees } from "~/app/admin/terms/MissingCommittees";
import { mockJsonResponse } from "../../../utils/testUtils";

jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: jest.fn() }),
}));

const term = (id: string, isActive: boolean): CommitteeTermResponse => ({
  id,
  label: id,
  isActive,
  startDate: calendarDateSchema.parse("2026-01-01"),
  endDate: calendarDateSchema.parse("2028-01-01"),
  createdAt: "2026-01-01T00:00:00.000Z",
  boundaryFile: null,
});
const preview = (termId: string, missing = false) => ({
  termId,
  termLabel: termId,
  unknownTownCodes: [],
  missing: missing
    ? [
        {
          cityTown: "GREECE",
          legDistrict: 5,
          electionDistrict: 7,
        },
      ]
    : [],
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("reloads a completed old-term preview after activating a different term", async () => {
  const fetchMock = jest
    .fn()
    .mockResolvedValueOnce(mockJsonResponse(preview("old-term")))
    .mockResolvedValueOnce(mockJsonResponse({ success: true }))
    .mockResolvedValueOnce(
      mockJsonResponse([term("old-term", false), term("new-term", true)]),
    )
    .mockResolvedValueOnce(mockJsonResponse(preview("new-term", true)))
    .mockResolvedValueOnce(
      mockJsonResponse({
        success: true,
        committeesCreated: 1,
        seatsCreated: 4,
      }),
    )
    .mockResolvedValueOnce(mockJsonResponse(preview("new-term")));
  globalThis.fetch = fetchMock;
  render(
    <TermsManagement
      initialTerms={[term("old-term", true), term("new-term", false)]}
    />,
  );
  await screen.findByText(/Every election district/);
  expect(
    screen.queryByRole("button", { name: "Create 1 committees" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Set Active" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Set Active",
    }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Create 1 committees" }),
  );
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/committees/missing",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ termId: "new-term" }),
      }),
    ),
  );
  await screen.findByText(/Every election district/);
});

it("refreshes a stale preview after the server rejects its term", async () => {
  const fetchMock = jest
    .fn()
    .mockResolvedValueOnce(mockJsonResponse(preview("old-term", true)))
    .mockResolvedValueOnce(
      mockJsonResponse({ error: "The active term changed" }, { status: 409 }),
    )
    .mockResolvedValueOnce(mockJsonResponse(preview("new-term")));
  globalThis.fetch = fetchMock;
  render(<MissingCommittees />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Create 1 committees" }),
  );
  await screen.findByText(/Every election district/);
  expect(screen.getByText("new-term")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenNthCalledWith(
    2,
    "/api/admin/committees/missing",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ termId: "old-term" }),
    }),
  );
});

it("lists missing committees by ED alone where the town has no districts", async () => {
  globalThis.fetch = jest.fn().mockResolvedValue(
    mockJsonResponse({
      ...preview("term-1"),
      missing: [
        { cityTown: "GREECE", legDistrict: 5, electionDistrict: 7 },
        { cityTown: "WHEATLAND", legDistrict: -1, electionDistrict: 3 },
      ],
    }),
  );
  const { container } = render(
    <TermsManagement initialTerms={[term("term-1", true)]} />,
  );
  await screen.findByRole("button", { name: "Create 2 committees" });
  expect(container).toHaveTextContent(/LD 5 ED 7/);
  expect(container).toHaveTextContent("WHEATLAND (1): ED 3");
  expect(container).not.toHaveTextContent(/-1/);
});
