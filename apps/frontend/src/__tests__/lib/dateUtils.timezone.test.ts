import { instantYear } from "~/lib/dateUtils";

describe("instantYear", () => {
  it("reads the year in the given zone, not in UTC", () => {
    const newYearsEveInNewYork = new Date("2027-01-01T03:00:00.000Z");
    expect(instantYear(newYearsEveInNewYork, "America/New_York")).toBe(2026);
    expect(instantYear(newYearsEveInNewYork, "UTC")).toBe(2027);
  });
});
