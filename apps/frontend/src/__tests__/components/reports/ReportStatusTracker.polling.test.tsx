/**
 * With realtime off (no Ably key), ReportStatusTracker polls the report's
 * status instead of subscribing, and stops once the report finishes.
 */
import React from "react";
import { act, render } from "@testing-library/react";

import {
  REPORT_STATUS_POLL_MS,
  ReportStatusTracker,
} from "~/app/components/ReportStatusTracker";
import { isRealtimeEnabled } from "~/lib/ably";

jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: jest.fn() },
}));

const mockUseChannel = jest.fn();
jest.mock("ably/react", () => ({
  AblyProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  ChannelProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useChannel: (...args: unknown[]) => mockUseChannel(...args) as unknown,
}));

// A jest.fn made in the factory: the tracker module asks once at import.
jest.mock("~/lib/ably", () => ({
  getAblyClient: () => ({}),
  isRealtimeEnabled: jest.fn(() => Promise.resolve(false)),
}));
const setRealtime = (on: boolean) =>
  jest.mocked(isRealtimeEnabled).mockResolvedValue(on);

function statusResponse(status: string, url: string | null = null) {
  return { ok: true, json: () => Promise.resolve({ status, url }) };
}

const fetchMock = jest.fn();

async function tick() {
  await act(async () => {
    jest.advanceTimersByTime(REPORT_STATUS_POLL_MS);
  });
}

describe("ReportStatusTracker without realtime", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    setRealtime(false);
    mockUseChannel.mockClear();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("polls until the report completes, then hands back its URL once", async () => {
    fetchMock
      .mockResolvedValueOnce(statusResponse("PROCESSING"))
      .mockResolvedValueOnce(statusResponse("COMPLETED", "https://r2.test/a"));
    const onComplete = jest.fn();
    render(<ReportStatusTracker reportId="job-1" onComplete={onComplete} />);
    await act(async () => undefined);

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
    render(<ReportStatusTracker reportId="job-2" onError={onError} />);
    await act(async () => undefined);

    await tick();
    expect(onError).toHaveBeenCalledTimes(1);
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps polling through a failed request", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(statusResponse("COMPLETED", "https://r2.test/b"));
    const onComplete = jest.fn();
    render(<ReportStatusTracker reportId="job-3" onComplete={onComplete} />);
    await act(async () => undefined);

    await tick();
    await tick();
    expect(onComplete).toHaveBeenCalledWith("https://r2.test/b");
  });

  it("stops polling when unmounted", async () => {
    fetchMock.mockResolvedValue(statusResponse("PROCESSING"));
    const { unmount } = render(<ReportStatusTracker reportId="job-4" />);
    await act(async () => undefined);

    unmount();
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("subscribes to Ably instead when realtime is on", async () => {
    setRealtime(true);
    render(<ReportStatusTracker reportId="job-5" />);
    await act(async () => undefined);

    expect(mockUseChannel).toHaveBeenCalledWith(
      "report-status-job-5",
      expect.any(Function),
    );
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
