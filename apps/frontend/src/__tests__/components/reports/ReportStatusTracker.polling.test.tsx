/**
 * How ReportStatusTracker learns a report finished. With realtime off (no Ably
 * key) it polls the report's status until it finishes, it's gone or the time
 * limit passes. With realtime on it subscribes, and checks the status once
 * after attaching in case the report finished before it was listening.
 */
import React from "react";
import { act, render } from "@testing-library/react";

import {
  REPORT_FAILED_MESSAGE,
  REPORT_GONE_MESSAGE,
  REPORT_STATUS_POLL_LIMIT_MS,
  REPORT_STATUS_POLL_MS,
  REPORT_STILL_RUNNING_MESSAGE,
  ReportStatusTracker,
} from "~/app/components/ReportStatusTracker";
import { isRealtimeEnabled } from "~/lib/ably";
import type { ReportStatusResponse } from "~/lib/reportStatus";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: jest.fn() },
}));

type Listener = (message: { data: unknown }) => void;
let mockListener: Listener | null = null;
const mockUseChannel = jest.fn();
jest.mock("ably/react", () => ({
  AblyProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  ChannelProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useChannel: (name: string, listener: Listener) => {
    mockUseChannel(name);
    mockListener = listener;
    return { channel: { attach: () => Promise.resolve(null) } };
  },
}));

jest.mock("~/lib/ably", () => ({
  getAblyClient: () => ({}),
  isRealtimeEnabled: jest.fn(() => Promise.resolve(false)),
}));
const setRealtime = (on: boolean) =>
  jest.mocked(isRealtimeEnabled).mockResolvedValue(on);

const statusResponse = (
  status: ReportStatusResponse["status"],
  url: string | null = null,
) => fetchJsonResponse({ status, url } satisfies ReportStatusResponse);

let fetchMock: ReturnType<typeof installFetchMock>;

/** Render, then let the realtime check settle. */
async function renderTracker(ui: React.ReactElement) {
  const result = render(ui);
  await act(async () => undefined);
  return result;
}

async function tick(ms = REPORT_STATUS_POLL_MS) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  setRealtime(false);
  mockUseChannel.mockClear();
  mockListener = null;
  fetchMock = installFetchMock(() =>
    Promise.resolve(statusResponse("PROCESSING")),
  );
});

afterEach(() => {
  jest.useRealTimers();
});

describe("ReportStatusTracker without realtime", () => {
  it("polls until the report completes, then hands back its URL once", async () => {
    fetchMock
      .mockResolvedValueOnce(statusResponse("PROCESSING"))
      .mockResolvedValueOnce(statusResponse("COMPLETED", "https://r2.test/a"));
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-1" onComplete={onComplete} />,
    );

    expect(mockUseChannel).not.toHaveBeenCalled();
    await tick();
    expect(fetchMock).toHaveBeenCalledWith("/api/reports/job-1");
    expect(onComplete).not.toHaveBeenCalled();

    await tick();
    expect(onComplete).toHaveBeenCalledWith("https://r2.test/a");

    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports a failed report and stops", async () => {
    fetchMock.mockResolvedValue(statusResponse("FAILED"));
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-2" onError={onError} />,
    );

    await tick();
    expect(onError).toHaveBeenCalledWith(REPORT_FAILED_MESSAGE);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("keeps polling through failed requests", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(fetchJsonResponse({ error: "boom" }, 500))
      .mockResolvedValueOnce(statusResponse("COMPLETED", "https://r2.test/b"));
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-3" onComplete={onComplete} />,
    );

    await tick();
    await tick();
    await tick();
    expect(onComplete).toHaveBeenCalledWith("https://r2.test/b");
  });

  it("stops when the report is gone", async () => {
    fetchMock.mockResolvedValue(fetchJsonResponse({ error: "x" }, 404));
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-6" onError={onError} />,
    );

    await tick();
    expect(onError).toHaveBeenCalledWith(REPORT_GONE_MESSAGE);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after the time limit", async () => {
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-7" onError={onError} />,
    );

    await tick(REPORT_STATUS_POLL_LIMIT_MS - REPORT_STATUS_POLL_MS);
    expect(onError).not.toHaveBeenCalled();
    await tick(2 * REPORT_STATUS_POLL_MS);
    expect(onError).toHaveBeenCalledWith(REPORT_STILL_RUNNING_MESSAGE);

    const calls = fetchMock.mock.calls.length;
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("stops polling when unmounted", async () => {
    const { unmount } = await renderTracker(
      <ReportStatusTracker reportId="job-4" />,
    );

    unmount();
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ReportStatusTracker with realtime", () => {
  beforeEach(() => setRealtime(true));

  it("subscribes, checks once after attaching, and doesn't poll", async () => {
    await renderTracker(<ReportStatusTracker reportId="job-5" />);

    expect(mockUseChannel).toHaveBeenCalledWith("report-status-job-5");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("catches a report that finished before it was listening", async () => {
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/c"),
    );
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-8" onComplete={onComplete} />,
    );

    expect(onComplete).toHaveBeenCalledWith("https://r2.test/c");
  });

  it("hands back a finished report once, from either source", async () => {
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/d"),
    );
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-9" onComplete={onComplete} />,
    );

    act(() => {
      mockListener?.({
        data: { jobId: "job-9", status: "COMPLETED", url: "https://r2.test/d" },
      });
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("shows the job's own error, or the generic one without it", async () => {
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-10" onError={onError} />,
    );
    act(() => {
      mockListener?.({
        data: { jobId: "job-10", status: "FAILED", error: "No voters" },
      });
    });
    expect(onError).toHaveBeenCalledWith("No voters");

    const onError2 = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-11" onError={onError2} />,
    );
    act(() => {
      mockListener?.({ data: { jobId: "job-11", status: "FAILED" } });
    });
    expect(onError2).toHaveBeenCalledWith(REPORT_FAILED_MESSAGE);
  });

  it("ignores a message it can't read", async () => {
    const onComplete = jest.fn();
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker
        reportId="job-12"
        onComplete={onComplete}
        onError={onError}
      />,
    );
    act(() => {
      mockListener?.({ data: "not a status" });
    });
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
