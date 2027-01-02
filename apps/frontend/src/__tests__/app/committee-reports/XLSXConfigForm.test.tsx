/** How the advanced committee report form says its report failed or finished. */
import React from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import posthog from "posthog-js";
import userEvent from "@testing-library/user-event";
import { XLSXConfigForm } from "~/app/committee-reports/XLSXConfigForm";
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
  installFetchMock(async () => answer);
  render(<XLSXConfigForm />);
  await userEvent.type(screen.getByLabelText(/Report Name/), "Test roster");
  await userEvent.click(screen.getByRole("button", { name: "Generate XLSX" }));
}
const opened = () => [...renderHook(() => useOpenedReports()).result.current];

beforeEach(() => {
  mockTracker = null;
  jest.mocked(posthog.capture).mockReset();
  resetOpenedReports();
});

it("shows in the form why the report failed, until it's sent again", async () => {
  await generate(fetchJsonResponse({ reportId: "r1" }));
  act(() => mockTracker?.onError("Too many pages."));
  expect(screen.getByRole("alert")).toHaveTextContent("Too many pages.");

  await userEvent.click(screen.getByRole("button", { name: "Generate XLSX" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("leaves a request that fails after leaving the page to the top bar", async () => {
  let answer: (response: FetchJsonResponse) => void = () => undefined;
  installFetchMock(() => new Promise((resolve) => (answer = resolve)));
  const { unmount } = render(<XLSXConfigForm />);
  await userEvent.type(screen.getByLabelText(/Report Name/), "Test roster");
  await userEvent.click(screen.getByRole("button", { name: "Generate XLSX" }));
  unmount();
  await act(async () =>
    answer(fetchJsonResponse({ error: "Admins only" }, 403)),
  );
  expect(
    renderHook(() => useUnstartedReports()).result.current.at(-1),
  ).toMatchObject({ href: "/committee-reports", message: "Admins only" });
});

it.each([
  ["counts as opened when it downloads by itself", true, ["r1"]],
  ["is left for the top bar to offer otherwise", false, []],
])("a finished report %s", async (_, autoDownload, expected) => {
  // jsdom can't follow the download link.
  const click = jest
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
  await generate(fetchJsonResponse({ reportId: "r1" }));
  if (!autoDownload) {
    await userEvent.click(
      screen.getByRole("switch", { name: "Auto-download" }),
    );
  }
  act(() => mockTracker?.onComplete("https://files.example/r1"));

  expect(click).toHaveBeenCalledTimes(autoDownload ? 1 : 0);
  expect(opened()).toEqual(expected);
  const downloads = jest
    .mocked(posthog.capture)
    .mock.calls.filter(([event]) => event === "report_downloaded");
  expect(downloads.map(([, props]) => props?.report_id as string)).toEqual(
    expected,
  );
  click.mockRestore();
});
