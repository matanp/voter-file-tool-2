import { homeGreeting, timeOfDayGreeting } from "~/components/home/greeting";

describe("home greeting", () => {
  it("uses the county's clock, not the server's UTC one", () => {
    // 01:30 UTC on Dec 4 is 20:30 on Dec 3 in Rochester.
    expect(timeOfDayGreeting(new Date("2026-12-04T01:30:00Z"))).toBe(
      "Good evening",
    );
    expect(timeOfDayGreeting(new Date("2026-12-03T14:00:00Z"))).toBe(
      "Good morning",
    );
    expect(timeOfDayGreeting(new Date("2026-12-03T18:00:00Z"))).toBe(
      "Good afternoon",
    );
  });

  it("greets by first name, or without a name when there is none", () => {
    const noon = new Date("2026-12-03T17:00:00Z");
    expect(homeGreeting("Jane Q. Public", noon)).toBe("Good afternoon, Jane");
    expect(homeGreeting(null, noon)).toBe("Good afternoon");
    expect(homeGreeting("  ", noon)).toBe("Good afternoon");
  });
});
