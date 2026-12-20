/**
 * isRealtimeEnabled asks the server once per page load, retries a failed
 * check, and assumes realtime on (without keeping that guess) if it can't tell.
 */
import type * as AblyLib from "~/lib/ably";
import { fetchJsonResponse, installFetchMock } from "../utils/mocks";

jest.mock("ably", () => ({ Realtime: class {} }));

/** A fresh copy of the module, so each test starts with nothing cached. */
function freshAbly(): typeof AblyLib {
  let mod: typeof AblyLib | undefined;
  jest.isolateModules(() => {
    mod = jest.requireActual<typeof AblyLib>("~/lib/ably");
  });
  return mod!;
}

describe("isRealtimeEnabled", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("is off when the server says so", async () => {
    const fetchMock = installFetchMock(() =>
      Promise.resolve(fetchJsonResponse({ realtime: false })),
    );
    await expect(freshAbly().isRealtimeEnabled()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledWith("/api/realtimeStatus");
  });

  it("is on when the server says so", async () => {
    installFetchMock(() =>
      Promise.resolve(fetchJsonResponse({ realtime: true })),
    );
    await expect(freshAbly().isRealtimeEnabled()).resolves.toBe(true);
  });

  it("asks only once per page load", async () => {
    const fetchMock = installFetchMock(() =>
      Promise.resolve(fetchJsonResponse({ realtime: false })),
    );
    const { isRealtimeEnabled } = freshAbly();
    await isRealtimeEnabled();
    await isRealtimeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a failed check and keeps the answer it gets", async () => {
    jest.useFakeTimers();
    const fetchMock = installFetchMock(() =>
      Promise.reject(new Error("offline")),
    );
    fetchMock.mockResolvedValueOnce(fetchJsonResponse({}, 500));
    fetchMock.mockResolvedValueOnce(fetchJsonResponse({ realtime: false }));
    const ably = freshAbly();

    const answer = ably.isRealtimeEnabled();
    await jest.advanceTimersByTimeAsync(ably.REALTIME_CHECK_RETRY_MS);
    await expect(answer).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("assumes on after every try fails, and asks again next time", async () => {
    jest.useFakeTimers();
    const fetchMock = installFetchMock(() =>
      Promise.reject(new Error("offline")),
    );
    const ably = freshAbly();

    const first = ably.isRealtimeEnabled();
    await jest.advanceTimersByTimeAsync(
      ably.REALTIME_CHECK_RETRY_MS * ably.REALTIME_CHECK_ATTEMPTS,
    );
    await expect(first).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(ably.REALTIME_CHECK_ATTEMPTS);

    fetchMock.mockResolvedValueOnce(fetchJsonResponse({ realtime: false }));
    await expect(ably.isRealtimeEnabled()).resolves.toBe(false);
  });

  it("treats an unexpected answer as a failed check", async () => {
    jest.useFakeTimers();
    const fetchMock = installFetchMock(() =>
      Promise.resolve(fetchJsonResponse({ realtime: "no" })),
    );
    const ably = freshAbly();

    const answer = ably.isRealtimeEnabled();
    await jest.advanceTimersByTimeAsync(
      ably.REALTIME_CHECK_RETRY_MS * ably.REALTIME_CHECK_ATTEMPTS,
    );
    await expect(answer).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(ably.REALTIME_CHECK_ATTEMPTS);
  });
});
