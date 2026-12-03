import { quickNameFromUrl } from "~/lib/recordSearchUrl";

describe("Voters name deep link", () => {
  it("reads trimmed names and treats blanks as absent", () => {
    expect(
      quickNameFromUrl(new URLSearchParams("firstName=%20Jane%20&lastName=")),
    ).toEqual({ firstName: "Jane", lastName: "" });
    expect(quickNameFromUrl(new URLSearchParams("firstName=&lastName=+"))).toBeNull();
    expect(quickNameFromUrl(null)).toBeNull();
  });

});
