/**
 * ReportStatusTracker records a watched job's final status once, named by the
 * request `trackReportRequested` remembered.
 */
import React from "react";
import { act, render } from "@testing-library/react";

import { ReportStatusTracker } from "~/app/components/ReportStatusTracker";
import { trackReportRequested } from "~/lib/analytics";
import type { ReportStatusResponse } from "~/lib/reportStatus";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

jest.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "user-7" } } }),
}));

type Listener = (message: { data: unknown }) => void;
let mockListener: Listener | null = null;
const mockChannel = { attach: () => Promise.resolve(null) };
jest.mock("ably/react", () => ({
  AblyProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  ChannelProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useChannel: (_channel: string, listener: Listener) => {
    mockListener = listener;
    return { channel: mockChannel };
  },
}));
jest.mock("~/lib/ably", () => ({
  getAblyClient: () => ({}),
  isRealtimeEnabled: () => Promise.resolve(true),
}));

/** Render, then let the realtime check settle so the subscriber mounts. */
async function renderTracker(ui: React.ReactElement) {
  render(ui);
  await act(async () => undefined);
}

let status: ReportStatusResponse["status"];
/** The server's status changes and Ably says to look. */
async function moveTo(next: typeof status) {
  status = next;
  await act(async () => mockListener?.({ data: {} }));
}

const events = (name: string) =>
  mockCapture.mock.calls.filter(([event]) => event === name);

describe("ReportStatusTracker analytics", () => {
  beforeEach(() => {
    mockCapture.mockClear();
    // The catch-up check after attaching finds the report still running.
    status = "PROCESSING";
    installFetchMock(() =>
      Promise.resolve(
        fetchJsonResponse({
          status,
          url: null,
          refusal: null,
        } satisfies ReportStatusResponse),
      ),
    );
  });

  it("records a failure once, with the requested report's type", async () => {
    trackReportRequested("job-1", { type: "voterList", format: "pdf" });
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-1" onError={onError} />,
    );

    await moveTo("FAILED");
    await moveTo("FAILED");

    expect(onError).toHaveBeenCalled();
    expect(events("report_failed")).toEqual([
      [
        "report_failed",
        {
          report_type: "VoterList",
          report_key: "voterList",
          format: "pdf",
          ms_since_request: expect.any(Number) as unknown,
        },
      ],
    ]);
  });

  it("records a completion and ignores progress updates", async () => {
    trackReportRequested("job-2", { type: "voterList", format: "xlsx" });
    await renderTracker(
      <ReportStatusTracker reportId="job-2" onComplete={jest.fn()} />,
    );

    await moveTo("PROCESSING");
    expect(events("report_completed")).toHaveLength(0);

    await moveTo("COMPLETED");
    expect(events("report_completed")).toHaveLength(1);
  });
});
