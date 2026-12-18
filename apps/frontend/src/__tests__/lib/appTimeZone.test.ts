import {
  APP_TIME_ZONE,
  DEFAULT_APP_TIME_ZONE,
  resolveAppTimeZone,
} from "~/lib/appTimeZone";

describe("resolveAppTimeZone", () => {
  it("defaults to the county's zone when unset or blank", () => {
    expect(resolveAppTimeZone(undefined)).toBe("America/New_York");
    expect(resolveAppTimeZone("")).toBe("America/New_York");
    expect(resolveAppTimeZone("  ")).toBe("America/New_York");
  });

  it("uses a configured zone", () => {
    expect(resolveAppTimeZone("America/Chicago")).toBe("America/Chicago");
    expect(resolveAppTimeZone(" America/Denver ")).toBe("America/Denver");
  });

  it("throws on a name that isn't a zone", () => {
    expect(() => resolveAppTimeZone("Eastern")).toThrow(
      'NEXT_PUBLIC_APP_TIME_ZONE is not an IANA time zone: "Eastern"',
    );
  });

  it("is the default when the env var isn't set", () => {
    expect(process.env.NEXT_PUBLIC_APP_TIME_ZONE).toBeUndefined();
    expect(APP_TIME_ZONE).toBe(DEFAULT_APP_TIME_ZONE);
  });
});
