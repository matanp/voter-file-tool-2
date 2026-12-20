import { resolveAppTimeZone } from "~/lib/appTimeZone";

describe("resolveAppTimeZone", () => {
  it.each([undefined, ""])("defaults to the county's zone for %p", (raw) => {
    expect(resolveAppTimeZone(raw)).toBe("America/New_York");
  });

  it("uses a configured zone", () => {
    expect(resolveAppTimeZone("America/Chicago")).toBe("America/Chicago");
  });

  it.each(["Eastern", "  "])("throws on %p, which isn't a zone", (raw) => {
    expect(() => resolveAppTimeZone(raw)).toThrow(
      `NEXT_PUBLIC_APP_TIME_ZONE is not an IANA time zone: "${raw}"`,
    );
  });
});
