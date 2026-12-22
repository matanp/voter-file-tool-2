import { formatRecentInstant } from "~/lib/dateUtils";

const NEW_YORK = "America/New_York";

describe("formatRecentInstant", () => {
  // 11:30 AM Eastern on Nov 21.
  const now = new Date("2026-11-21T16:30:00Z");

  it.each([
    ["2026-11-21T15:15:00Z", "Today 10:15 AM"],
    // Already Nov 21 in UTC, still the 20th in the county.
    ["2026-11-21T02:19:00Z", "Yesterday 9:19 PM"],
    ["2026-11-19T21:02:00Z", "Nov 19, 4:02 PM"],
    ["2025-11-15T21:02:00Z", "Nov 15, 2025"],
    ["not a date", ""],
  ])("formats %s as %j", (instant, expected) => {
    expect(formatRecentInstant(instant, now, NEW_YORK)).toBe(expected);
  });

  it("says Yesterday across New Year and a clock change", () => {
    expect(
      formatRecentInstant(
        "2026-12-31T20:00:00Z",
        new Date("2027-01-01T15:00:00Z"),
        NEW_YORK,
      ),
    ).toBe("Yesterday 3:00 PM");
    // Clocks went back on Nov 1, 2026: that day had 25 hours.
    expect(
      formatRecentInstant(
        "2026-11-01T04:30:00Z",
        new Date("2026-11-02T04:45:00Z"),
        NEW_YORK,
      ),
    ).toBe("Today 12:30 AM");
  });
});
