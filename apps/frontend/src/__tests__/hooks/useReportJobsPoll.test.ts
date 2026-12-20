import { act, renderHook } from "@testing-library/react";
import { useReportJobsPoll } from "~/hooks/useReportJobsPoll";

function statusResponse(signature: string) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ signature, running: 0, failed: 0 }),
  } as Response);
}

let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  jest.useFakeTimers();
  visibility = "visible";
  jest
    .spyOn(document, "visibilityState", "get")
    .mockImplementation(() => visibility);
  global.fetch = jest.fn(() => statusResponse("a|0"));
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

describe("useReportJobsPoll", () => {
  it("checks every 5 s while a job runs, every 30 s otherwise", async () => {
    const onChange = jest.fn();
    const { rerender } = renderHook(
      ({ running }) => useReportJobsPoll({ signature: "a|0", running, onChange }),
      { initialProps: { running: true } },
    );

    await advance(5000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith("/api/reports/status");

    rerender({ running: false });
    await advance(29000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await advance(1000);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("calls onChange when the signature changed, and not when it didn't", async () => {
    const onChange = jest.fn();
    const { rerender } = renderHook(
      ({ signature }) =>
        useReportJobsPoll({ signature, running: true, onChange }),
      { initialProps: { signature: "a|0" } },
    );

    await advance(5000);
    expect(onChange).not.toHaveBeenCalled();

    rerender({ signature: "a,b|0" });
    await advance(5000);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("skips while the tab is hidden and checks when it comes back", async () => {
    const onChange = jest.fn();
    jest.mocked(global.fetch).mockImplementation(() => statusResponse("b|0"));
    renderHook(() =>
      useReportJobsPoll({ signature: "a|0", running: true, onChange }),
    );

    visibility = "hidden";
    await advance(5000);
    expect(global.fetch).not.toHaveBeenCalled();

    visibility = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps quiet when the check fails", async () => {
    const onChange = jest.fn();
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    jest
      .mocked(global.fetch)
      .mockImplementation(() =>
        Promise.resolve({ ok: false, status: 500 } as Response),
      );
    renderHook(() =>
      useReportJobsPoll({ signature: "a|0", running: true, onChange }),
    );

    await advance(5000);

    expect(onChange).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });
});
