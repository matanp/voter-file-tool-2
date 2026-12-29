const mockCapture = jest.fn<void, unknown[]>();
jest.mock("posthog-js", () => ({
  __esModule: true,
  default: { capture: (...args: unknown[]) => mockCapture(...args) },
}));

import {
  actionName,
  errorCode,
  noteReportHeard,
  outcomeOf,
  track,
  trackAutoDownload,
  trackReportRequested,
  trackReportStatus,
} from "~/lib/analytics";

describe("analytics", () => {
  beforeEach(() => mockCapture.mockReset());

  it("passes the event and properties to PostHog", () => {
    track("action_failed", {
      action: "committee/remove",
      error_code: "http_500",
      http_status: 500,
    });
    expect(mockCapture).toHaveBeenCalledWith("action_failed", {
      action: "committee/remove",
      error_code: "http_500",
      http_status: 500,
    });
  });

  it("swallows PostHog errors", () => {
    mockCapture.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() =>
      track("action_failed", {
        action: "x",
        error_code: "y",
        http_status: null,
      }),
    ).not.toThrow();
  });

  it("names actions by endpoint path", () => {
    expect(actionName("/api/committee/add")).toBe("committee/add");
    expect(actionName("/api/committee/remove?x=1")).toBe("committee/remove");
  });

  it("passes codes through but never free text", () => {
    expect(errorCode("INELIGIBLE", 422)).toBe("INELIGIBLE");
    expect(errorCode("Voter Jane Doe not found", 404)).toBe("http_404");
    expect(errorCode(undefined, null)).toBe("network_error");
  });

  it("maps drawer failures to outcomes", () => {
    expect(outcomeOf(null)).toBe("success");
    expect(outcomeOf({ kind: "ineligible" })).toBe("ineligible");
    expect(outcomeOf({ kind: "error" })).toBe("error");
  });

  it("names a requested report job and its later status", () => {
    trackReportRequested("r1", { type: "voterList", format: "xlsx" }, 0);
    expect(mockCapture).toHaveBeenLastCalledWith("report_requested", {
      report_id: "r1",
      report_type: "VoterList",
      report_key: "voterList",
      format: "xlsx",
    });

    trackReportStatus("r1", "FAILED", 4200);
    expect(mockCapture).toHaveBeenLastCalledWith("report_failed", {
      report_id: "r1",
      report_type: "VoterList",
      report_key: "voterList",
      format: "xlsx",
      ms_since_request: 4200,
      ms_click_to_ready: expect.any(Number) as unknown,
      tab_was_hidden: false,
    });
  });

  it("records a request's end once, and nothing for another tab's", () => {
    trackReportRequested("r2", { type: "voterList", format: "xlsx" }, 0);
    mockCapture.mockReset();

    trackReportStatus("elsewhere", "COMPLETED", 1);
    trackReportStatus("r2", "COMPLETED", 1);
    trackReportStatus("r2", "COMPLETED", 1);

    expect(mockCapture.mock.calls.map(([event]) => event as string)).toEqual([
      "report_completed",
    ]);
  });

  it("reports an unknown report key as given", () => {
    trackReportRequested(undefined, { type: "mystery" }, 0);
    expect(mockCapture).toHaveBeenLastCalledWith("report_requested", {
      report_id: null,
      report_type: "mystery",
      report_key: "mystery",
      format: null,
    });
  });

  describe("from the click to the tab hearing the report ended", () => {
    let now = 0;
    beforeEach(() => {
      now = 1000;
      jest.spyOn(performance, "now").mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    const hideTab = () => {
      jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    };
    const completed = () =>
      expect(mockCapture).toHaveBeenLastCalledWith(
        "report_completed",
        expect.anything(),
      );
    const lastProps = () => mockCapture.mock.lastCall?.[1];

    it("counts to the top bar's answer", () => {
      trackReportRequested("t1", { type: "voterList" }, 400);
      now = 5000;
      trackReportStatus("t1", "COMPLETED", 1);
      completed();
      expect(lastProps()).toMatchObject({
        ms_click_to_ready: 4600,
        tab_was_hidden: false,
      });
    });

    it("counts to the form's answer when that came first", () => {
      trackReportRequested("t2", { type: "voterList" }, 400);
      now = 2000;
      noteReportHeard("t2");
      now = 5000;
      hideTab();
      trackReportStatus("t2", "COMPLETED", 1);
      expect(lastProps()).toMatchObject({
        ms_click_to_ready: 1600,
        tab_was_hidden: false,
      });
    });

    it("says when the tab was hidden while waiting", () => {
      trackReportRequested("t3", { type: "voterList" }, 400);
      hideTab();
      trackReportStatus("t3", "COMPLETED", 1);
      expect(lastProps()).toMatchObject({ tab_was_hidden: true });
    });

    it("says when the tab was already hidden as the job was accepted", () => {
      hideTab();
      trackReportRequested("t4", { type: "voterList" }, 400);
      trackReportStatus("t4", "COMPLETED", 1);
      expect(lastProps()).toMatchObject({ tab_was_hidden: true });
    });
  });

  it("records a file the form saved by itself", () => {
    trackAutoDownload("r3", "ldCommittees");
    expect(mockCapture).toHaveBeenLastCalledWith("report_downloaded", {
      report_id: "r3",
      report_type: "CommitteeReport",
      format: "xlsx",
      via: "auto",
      ms_since_request: null,
    });
  });
});
