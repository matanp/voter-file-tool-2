/**
 * How ReportStatusTracker learns a report finished. With realtime off (no Ably
 * key) it polls the report's status until it finishes, it's gone or the time
 * limit passes. With realtime on it subscribes, and checks the status after
 * attaching and on each message, whose contents it never uses. If realtime
 * doesn't work it polls.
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

let mockSession: { user: { id: string } } | null;
jest.mock("next-auth/react", () => ({
  useSession: () => ({ data: mockSession }),
}));

type Listener = (message: { data: unknown }) => void;
let mockListener: Listener | null = null;
const mockUseChannel = jest.fn();
// One object, as Ably returns: a new one each render would attach again.
const mockChannel = { attach: jest.fn<Promise<null>, []>() };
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
    return { channel: mockChannel };
  },
}));

const mockNoteReportHeard = jest.fn<void, [string]>();
jest.mock("~/lib/analytics", () => ({
  noteReportHeard: (id: string) => mockNoteReportHeard(id),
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
  refusal: string | null = null,
) => fetchJsonResponse({ status, url, refusal } satisfies ReportStatusResponse);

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
  mockNoteReportHeard.mockClear();
  mockListener = null;
  mockSession = { user: { id: "user-7" } };
  mockChannel.attach.mockReset().mockResolvedValue(null);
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

    expect(mockNoteReportHeard).not.toHaveBeenCalled();
    await tick();
    expect(onComplete).toHaveBeenCalledWith("https://r2.test/a");
    expect(mockNoteReportHeard.mock.calls).toEqual([["job-1"]]);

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

    expect(mockUseChannel).toHaveBeenCalledWith("report-status:user-7:job-5");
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

  /** Deliver a message, then let the check it causes settle. */
  async function message(data: unknown) {
    await act(async () => mockListener?.({ data }));
  }

  it("hands back the server's URL once, never the message's", async () => {
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-9" onComplete={onComplete} />,
    );
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/d"),
    );

    const forged = {
      jobId: "job-9",
      status: "COMPLETED",
      url: "https://evil.test/x",
    };
    await message(forged);
    await message(forged);

    expect(onComplete.mock.calls).toEqual([["https://r2.test/d"]]);
  });

  it("ignores a message that says a running report is done", async () => {
    const onComplete = jest.fn();
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker
        reportId="job-12"
        onComplete={onComplete}
        onError={onError}
      />,
    );

    await message({ status: "COMPLETED", url: "https://evil.test/x" });
    await message({ status: "FAILED", error: "Call this number" });

    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    ["the reason for a refusal", "Too many pages.", "Too many pages."],
    ["the generic message without one", null, REPORT_FAILED_MESSAGE],
  ])("shows %s", async (_name, refusal, shown) => {
    const onError = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-10" onError={onError} />,
    );
    fetchMock.mockResolvedValue(statusResponse("FAILED", null, refusal));

    await message({ status: "FAILED" });

    expect(onError.mock.calls).toEqual([[shown]]);
  });

  it("polls when the check after a message fails", async () => {
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-13" onComplete={onComplete} />,
    );
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/e"),
    );

    await message({ status: "COMPLETED" });
    expect(onComplete).not.toHaveBeenCalled();
    await tick();

    expect(onComplete.mock.calls).toEqual([["https://r2.test/e"]]);
  });

  it("polls when the channel is refused", async () => {
    mockChannel.attach.mockRejectedValue(new Error("not permitted"));
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/f"),
    );
    const onComplete = jest.fn();
    await renderTracker(
      <ReportStatusTracker reportId="job-14" onComplete={onComplete} />,
    );
    await tick();

    expect(onComplete.mock.calls).toEqual([["https://r2.test/f"]]);
  });

  it("polls when it doesn't know who the user is", async () => {
    mockSession = null;
    await renderTracker(<ReportStatusTracker reportId="job-15" />);
    await tick();

    expect(mockUseChannel).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does nothing more for a finished report when the session ends", async () => {
    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/g"),
    );
    const onError = jest.fn();
    const ui = () => (
      <ReportStatusTracker reportId="job-16" onError={onError} />
    );
    const { rerender } = await renderTracker(ui());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    mockSession = null;
    fetchMock.mockResolvedValue(fetchJsonResponse({ error: "x" }, 404));
    rerender(ui());
    await tick();
    await tick();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("ignores a late answer about the report it tracked before", async () => {
    const onComplete = jest.fn();
    const { rerender } = await renderTracker(
      <ReportStatusTracker reportId="job-a" onComplete={onComplete} />,
    );
    let answerA: (res: ReturnType<typeof statusResponse>) => void = () =>
      undefined;
    fetchMock.mockReturnValueOnce(
      new Promise<ReturnType<typeof statusResponse>>((resolve) => {
        answerA = resolve;
      }),
    );
    await message({ status: "COMPLETED" });

    rerender(<ReportStatusTracker reportId="job-b" onComplete={onComplete} />);
    await act(async () => undefined);
    await act(async () =>
      answerA(statusResponse("COMPLETED", "https://r2.test/a")),
    );
    expect(onComplete).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      statusResponse("COMPLETED", "https://r2.test/b"),
    );
    await message({ status: "COMPLETED" });
    expect(onComplete.mock.calls).toEqual([["https://r2.test/b"]]);
  });
});
