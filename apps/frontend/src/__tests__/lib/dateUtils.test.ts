import {
  formatInstantDateForDisplay,
  formatInstantDateNumeric,
  formatInstantDateTime,
  formatRecentInstant,
  formatCalendarDateForForm,
  parseCalendarDate,
  parseTermDateRange,
} from "~/lib/dateUtils";
import { calendarDateSchema } from "@voter-file-tool/shared-validators";

describe("parseCalendarDate", () => {
  describe("YYYY-MM-DD format parsing", () => {
    it("should parse calendar dates correctly without timezone shift", () => {
      // Test various dates to ensure they parse to the correct calendar date
      const testCases = [
        { input: "1990-01-01", expected: { year: 1990, month: 0, day: 1 } },
        { input: "2024-12-25", expected: { year: 2024, month: 11, day: 25 } },
        { input: "2024-06-15", expected: { year: 2024, month: 5, day: 15 } },
        { input: "2023-02-28", expected: { year: 2023, month: 1, day: 28 } },
        { input: "2024-02-29", expected: { year: 2024, month: 1, day: 29 } }, // Leap year
      ];

      testCases.forEach(({ input, expected }) => {
        const result = parseCalendarDate(input);
        expect(result).not.toBeNull();
        expect(result?.getFullYear()).toBe(expected.year);
        expect(result?.getMonth()).toBe(expected.month); // getMonth() is 0-indexed
        expect(result?.getDate()).toBe(expected.day);
      });
    });

    it("should handle edge cases correctly", () => {
      // Test leap year edge case
      expect(parseCalendarDate("2024-02-29")?.getDate()).toBe(29);

      // Test invalid date rollover (JavaScript behavior)
      expect(parseCalendarDate("2023-02-29")?.getDate()).toBe(1); // Rolls over to March 1st

      // Test null/undefined inputs
      expect(parseCalendarDate(null)).toBeNull();
      expect(parseCalendarDate(undefined)).toBeNull();
      expect(parseCalendarDate("")).toBeNull();

      // Test invalid format
      expect(parseCalendarDate("invalid-date")).toBeNull();
    });

    it("should handle non-YYYY-MM-DD formats using standard parsing", () => {
      // These should fall back to standard Date parsing
      const result1 = parseCalendarDate("2024-12-25T10:30:00Z");
      expect(result1).not.toBeNull();

      const result2 = parseCalendarDate("Dec 25, 2024");
      expect(result2).not.toBeNull();

      const result3 = parseCalendarDate("12/25/2024");
      expect(result3).not.toBeNull();
    });
  });

  describe("timezone consistency", () => {
    it("should produce consistent results regardless of local timezone", () => {
      // This test ensures that YYYY-MM-DD dates are parsed consistently
      // regardless of the user's timezone setting
      const testDate = "2024-12-25";
      const result = parseCalendarDate(testDate);

      // The key assertion: the date components should match the input string
      expect(result?.getFullYear()).toBe(2024);
      expect(result?.getMonth()).toBe(11); // December is month 11
      expect(result?.getDate()).toBe(25);

      // Additional check: ensure it's constructed at noon UTC
      expect(result?.getUTCHours()).toBe(12);
      expect(result?.getUTCMinutes()).toBe(0);
      expect(result?.getUTCSeconds()).toBe(0);
    });
  });
});

describe("parseTermDateRange", () => {
  const day = (text: string) => calendarDateSchema.parse(text);

  it("gives both days as UTC midnight", () => {
    expect(parseTermDateRange(day("2026-01-01"), day("2028-12-31"))).toEqual({
      ok: true,
      start: new Date("2026-01-01T00:00:00.000Z"),
      end: new Date("2028-12-31T00:00:00.000Z"),
    });
  });

  it("rejects end on or before start", () => {
    expect(parseTermDateRange(day("2026-01-01"), day("2026-01-01"))).toEqual({
      ok: false,
      error: "End date must be after start date",
    });
    expect(parseTermDateRange(day("2028-01-01"), day("2026-01-01"))).toEqual({
      ok: false,
      error: "End date must be after start date",
    });
  });
});

describe("formatCalendarDateForForm", () => {
  it("formats UTC calendar parts as YYYY-MM-DD", () => {
    expect(
      formatCalendarDateForForm(new Date("2026-01-01T12:00:00.000Z")),
    ).toBe("2026-01-01");
  });
});

describe("Instant formatters", () => {
  it("refuse a CalendarDate when compiling", () => {
    const day = calendarDateSchema.parse("2026-11-03");
    const misuses = () => [
      // @ts-expect-error a CalendarDate has no time or zone
      formatInstantDateForDisplay(day),
      // @ts-expect-error a CalendarDate has no time or zone
      formatInstantDateNumeric(day),
      // @ts-expect-error a CalendarDate has no time or zone
      formatInstantDateTime(day),
      // @ts-expect-error a CalendarDate has no time or zone
      formatRecentInstant(day, new Date()),
    ];
    expect(misuses).toBeDefined();
  });
});

describe("formatInstantDateForDisplay", () => {
  // 9pm Eastern on Nov 17, 02:00 UTC on Nov 18.
  const EVENING_EASTERN = "2026-11-18T02:00:00.000Z";
  const RealDateTimeFormat = Intl.DateTimeFormat;
  const realToLocaleDateString = Date.prototype.toLocaleDateString;

  /**
   * Makes `Intl.DateTimeFormat` and `Date#toLocaleDateString` default to
   * `timeZone`, standing in for the runtime's zone (Jest runs in Eastern).
   */
  function useDefaultTimeZone(timeZone: string) {
    jest
      .spyOn(Intl, "DateTimeFormat")
      .mockImplementation(
        (
          locales?: Intl.LocalesArgument,
          options?: Intl.DateTimeFormatOptions,
        ) => new RealDateTimeFormat(locales, { timeZone, ...options }),
      );
    jest
      .spyOn(Date.prototype, "toLocaleDateString")
      .mockImplementation(function (
        this: Date,
        locales?: Intl.LocalesArgument,
        options?: Intl.DateTimeFormatOptions,
      ) {
        return realToLocaleDateString.call(this, locales, {
          timeZone,
          ...options,
        });
      });
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows an evening submission on its App Time Zone day", () => {
    expect(formatInstantDateForDisplay(EVENING_EASTERN)).toBe("Nov 17, 2026");
    expect(formatInstantDateForDisplay(new Date(EVENING_EASTERN))).toBe(
      "Nov 17, 2026",
    );
  });

  it.each(["UTC", "America/Los_Angeles"])(
    "prints the App Time Zone day when the runtime is in %s",
    async (zone) => {
      useDefaultTimeZone(zone);
      // A fresh module: formatters cached by earlier tests would skip the spy.
      jest.resetModules();
      const fresh = await import("~/lib/dateUtils");

      expect(fresh.formatInstantDateForDisplay(EVENING_EASTERN)).toBe(
        "Nov 17, 2026",
      );
      // 11pm Pacific on Nov 17 is already Nov 18 in the East.
      expect(fresh.formatInstantDateForDisplay("2026-11-18T07:00:00.000Z")).toBe(
        "Nov 18, 2026",
      );
      expect(fresh.formatInstantDateNumeric(EVENING_EASTERN)).toBe("11/17/2026");
      expect(fresh.formatInstantDateTime(EVENING_EASTERN)).toBe(
        "Nov 17, 2026, 9:00 PM EST",
      );
    },
  );

  it("returns an empty string for an invalid instant", () => {
    expect(formatInstantDateForDisplay("not a date")).toBe("");
  });
});

describe("instant formatters in another zone", () => {
  // 9pm Eastern on Nov 17, 02:00 UTC on Nov 18.
  const EVENING_EASTERN = "2026-11-18T02:00:00.000Z";

  it("print the App Time Zone day and time by default", () => {
    expect(formatInstantDateNumeric(EVENING_EASTERN)).toBe("11/17/2026");
    expect(formatInstantDateTime(EVENING_EASTERN)).toBe(
      "Nov 17, 2026, 9:00 PM EST",
    );
  });

  it("print the day and time in the zone they're given", () => {
    expect(formatInstantDateForDisplay(EVENING_EASTERN, "UTC")).toBe(
      "Nov 18, 2026",
    );
    expect(
      formatInstantDateForDisplay(EVENING_EASTERN, "America/Los_Angeles"),
    ).toBe("Nov 17, 2026");
    expect(formatInstantDateNumeric(EVENING_EASTERN, "UTC")).toBe(
      "11/18/2026",
    );
    expect(formatInstantDateTime(EVENING_EASTERN, "America/Chicago")).toBe(
      "Nov 17, 2026, 8:00 PM CST",
    );
  });

  it("return an empty string for an invalid instant", () => {
    expect(formatInstantDateNumeric("not a date")).toBe("");
    expect(formatInstantDateTime("not a date")).toBe("");
  });
});
