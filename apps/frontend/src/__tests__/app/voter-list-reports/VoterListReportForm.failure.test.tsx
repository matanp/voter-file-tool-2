/** How the voter list form says its report failed or finished. */
import React from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VoterListReportForm } from "~/app/voter-list-reports/VoterListReportForm";
import {
  resetOpenedReports,
  useOpenedReports,
} from "~/components/reports/openedReports";
import {
  fetchJsonResponse,
  installFetchMock,
  type FetchJsonResponse,
} from "../../utils/mocks";

jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: jest.fn() },
}));
jest.mock("~/components/providers/GlobalContext", () => ({
  GlobalContext: React.createContext({
    actingPrivilege: "Admin",
    setActingPrivilege: () => undefined,
  }),
}));
const mockQuery = [{ field: "lastName", values: ["SAMPLE"] }];
jest.mock("~/contexts/VoterSearchContext", () => ({
  useVoterSearch: () => ({
    flattenedSearchQuery: mockQuery,
    fieldsList: [],
    clearSearchQuery: () => undefined,
  }),
}));

type TrackerProps = {
  onComplete: (url: string) => void;
  onError: (message: string) => void;
};
let mockTracker: TrackerProps | null = null;
jest.mock("~/app/components/ReportStatusTracker", () => ({
  ReportStatusTracker: (props: TrackerProps) => {
    mockTracker = props;
    return null;
  },
}));

async function generate(answer: FetchJsonResponse) {
  installFetchMock(async (input) =>
    String(input).includes("generateReport")
      ? answer
      : fetchJsonResponse({ data: [], totalRecords: 3 }),
  );
  render(<VoterListReportForm />);
  await userEvent.type(await screen.findByLabelText("Report Name"), "Test");
  await userEvent.click(screen.getByRole("button", { name: /^Generate/ }));
}

beforeEach(() => {
  mockTracker = null;
  resetOpenedReports();
});

it("shows in the form why the request was refused", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  await generate(fetchJsonResponse({ error: "Admins only" }, 403));
  expect(await screen.findByRole("alert")).toHaveTextContent("Admins only");
});

it("shows in the form why the job failed", async () => {
  await generate(fetchJsonResponse({ reportId: "v1" }));
  act(() => mockTracker?.onError("Too many rows."));
  expect(screen.getByRole("alert")).toHaveTextContent("Too many rows.");
});

it("counts a report it downloads by itself as opened", async () => {
  // jsdom can't follow the download link.
  const click = jest
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
  await generate(fetchJsonResponse({ reportId: "v1" }));
  act(() => mockTracker?.onComplete("https://files.example/v1"));
  expect(click).toHaveBeenCalledTimes(1);
  const { result } = renderHook(() => useOpenedReports());
  expect([...result.current]).toEqual(["v1"]);
  click.mockRestore();
});
