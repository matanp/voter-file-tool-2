import { quickNameFromUrl, recordSearchHref } from "~/lib/recordSearchUrl";

describe("Voters name deep link", () => {
  it("reads trimmed names and treats blanks as absent", () => {
    expect(
      quickNameFromUrl(new URLSearchParams("firstName=%20Jane%20&lastName=")),
    ).toEqual({ firstName: "Jane", lastName: "" });
    expect(quickNameFromUrl(new URLSearchParams("firstName=&lastName=+"))).toBeNull();
    expect(quickNameFromUrl(null)).toBeNull();
  });

  it("builds the link the home form submits to", () => {
    expect(recordSearchHref({ firstName: "Jane", lastName: "O'Neil" })).toBe(
      "/recordsearch?firstName=Jane&lastName=O%27Neil",
    );
    expect(recordSearchHref({})).toBe("/recordsearch");
  });
});
