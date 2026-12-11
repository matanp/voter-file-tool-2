/** isRealtimeEnabled asks the server once and assumes realtime on if it can't tell. */
import { isRealtimeEnabled, resetRealtimeEnabledForTests } from "~/lib/ably";

jest.mock("ably", () => ({ Realtime: class {} }));

const fetchMock = jest.fn();

describe("isRealtimeEnabled", () => {
  beforeEach(() => {
    resetRealtimeEnabledForTests();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  const respond = (ok: boolean, body: unknown) =>
    fetchMock.mockResolvedValue({ ok, json: () => Promise.resolve(body) });

  it("is off when the server says so", async () => {
    respond(true, { realtime: false });
    await expect(isRealtimeEnabled()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledWith("/api/generateRealtimeToken");
  });

  it("is on when the server says so", async () => {
    respond(true, { realtime: true });
    await expect(isRealtimeEnabled()).resolves.toBe(true);
  });

  it("assumes on when the check fails", async () => {
    respond(false, {});
    await expect(isRealtimeEnabled()).resolves.toBe(true);
    resetRealtimeEnabledForTests();
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(isRealtimeEnabled()).resolves.toBe(true);
  });

  it("asks only once per page load", async () => {
    respond(true, { realtime: false });
    await isRealtimeEnabled();
    await isRealtimeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
