import {
  blankPrompt,
  leftOutNote,
  nothingSearchedNote,
} from "~/lib/blankFilters";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";

const rows = (...names: string[]) =>
  names.map((name) => SEARCH_FIELDS.find((field) => field.name === name)!);

describe("blank filter wording", () => {
  it("has a prompt of its own for every field", () => {
    const fields = SEARCH_FIELDS.filter((field) => field.name !== "empty");
    expect(fields.map(blankPrompt)).not.toContain("enter a value");
  });

  it("names the blanks a search left out", () => {
    expect(leftOutNote(rows("zipCode"))).toBe(
      "Left out zip code, still blank.",
    );
    expect(leftOutNote(rows("zipCode", "DOB", "party"))).toBe(
      "Left out zip code, date of birth, and party, still blank.",
    );
  });

  it("agrees with the number of blanks when nothing was searched", () => {
    expect(nothingSearchedNote(rows("zipCode"))).toBe(
      "Nothing was searched: zip code is still blank.",
    );
    expect(nothingSearchedNote(rows("zipCode", "address"))).toBe(
      "Nothing was searched: zip code and address are still blank.",
    );
    expect(nothingSearchedNote(rows("additionalCriteria"))).toBe(
      "Nothing was searched: additional criteria are still blank.",
    );
  });
});
