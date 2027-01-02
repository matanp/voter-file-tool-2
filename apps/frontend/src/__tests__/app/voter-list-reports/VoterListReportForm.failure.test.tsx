/** How the voter list form says its report failed or finished. */
import React from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import posthog from "posthog-js";
import userEvent from "@testing-library/user-event";
import { VoterListReportForm } from "~/app/voter-list-reports/VoterListReportForm";
import {
  resetOpenedReports,
  useOpenedReports,
} from "~/components/reports/openedReports";
import { useUnstartedReports } from "~/components/reports/unstartedReports";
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
const mockNoQuery: typeof mockQuery = [];
jest.mock("~/contexts/VoterSearchContext", () => ({
  useVoterSearch: () => {
    const [query, setQuery] = React.useState(mockQuery);
    return {
      flattenedSearchQuery: query,
      fieldsList: [],
      clearSearchQuery: () => setQuery(mockNoQuery),
    };
  },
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

async function generate(
  answer: FetchJsonResponse | Promise<FetchJsonResponse>,
) {
  installFetchMock(async (input) =>
    String(input).includes("generateReport")
      ? answer
      : fetchJsonResponse({ data: [], totalRecords: 3 }),
  );
  const view = render(<VoterListReportForm />);
  await userEvent.type(await screen.findByLabelText("Report Name"), "Test");
  await userEvent.click(screen.getByRole("button", { name: /^Generate/ }));
  return view;
}

/** Sends the request and returns what refuses it. */
async function generateThenRefuse() {
  let answer: (response: FetchJsonResponse) => void = () => undefined;
  const view = await generate(new Promise((resolve) => (answer = resolve)));
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  const refuse = () =>
    act(async () => answer(fetchJsonResponse({ error: "Admins only" }, 403)));
  return { ...view, refuse };
}

beforeEach(() => {
  mockTracker = null;
  jest.mocked(posthog.capture).mockReset();
  resetOpenedReports();
});

it("shows in the form why the request was refused", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  await generate(fetchJsonResponse({ error: "Admins only" }, 403));
  expect(await screen.findByRole("alert")).toHaveTextContent("Admins only");
});

it("still shows why when the search was cleared before the answer", async () => {
  const { refuse } = await generateThenRefuse();
  await userEvent.click(screen.getByRole("button", { name: /Clear Search/i }));
  expect(screen.queryByLabelText("Report Name")).not.toBeInTheDocument();
  await refuse();
  expect(screen.getByRole("alert")).toHaveTextContent("Admins only");
});

it("leaves a request that fails after leaving the page to the top bar", async () => {
  const { unmount, refuse } = await generateThenRefuse();
  unmount();
  await refuse();
  expect(
    renderHook(() => useUnstartedReports()).result.current.at(-1),
  ).toMatchObject({ type: "VoterList", href: "/voter-list-reports" });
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
  expect(posthog.capture).toHaveBeenCalledWith(
    "report_downloaded",
    expect.objectContaining({
      report_id: "v1",
      report_type: "VoterList",
      via: "auto",
    }),
  );
  click.mockRestore();
});
