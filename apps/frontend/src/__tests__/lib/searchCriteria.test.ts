import { day } from "~/__tests__/utils/searchTestUtils";
import { searchCriteria } from "~/lib/searchCriteria";
import { SEARCH_FIELDS } from "~/lib/constants/searchFields";
import type { BaseSearchField, SearchField } from "~/types/searchFields";

/** The builder's row `name`, with values for some of its sub-fields. */
function compound(
  name: string,
  values: Record<string, BaseSearchField["value"]>,
): SearchField {
  const row = SEARCH_FIELDS.find((f) => f.name === name);
  if (!row?.compoundType) throw new Error(`no compound row ${name}`);
  return {
    ...row,
    fields: row.fields
      .filter((f) => f.name in values)
      .map((f) => ({ ...f, value: values[f.name] })),
  };
}
const single = (
  name: BaseSearchField["name"],
  value: BaseSearchField["value"],
): SearchField => {
  const row = SEARCH_FIELDS.find((f) => f.name === name);
  if (!row || row.compoundType) throw new Error(`no row ${name}`);
  return { ...row, value };
};

describe("searchCriteria", () => {
  it("labels each filled field and joins several values", () => {
    expect(
      searchCriteria([
        compound("name", { firstName: ["Alex", "Alexa"], lastName: "Sample" }),
        single("party", ["DEM"]),
        compound("district", { electionDistrict: 6 }),
      ]),
    ).toEqual([
      "First name: Alex, Alexa",
      "Last name: Sample",
      "Party: DEM",
      "Election district: 6",
    ]);
  });

  it("shows a checkbox by its label alone, and only when checked", () => {
    expect(
      searchCriteria([
        compound("additionalCriteria", { hasEmail: true, hasPhone: false }),
      ]),
    ).toEqual(["Only records with an email"]);
  });

  it("formats dates of birth: one day, a range, and open ends", () => {
    const start = day("1950-01-02");
    const end = day("1960-12-31");
    expect(
      searchCriteria([single("DOB", { mode: "single", singleDate: start })]),
    ).toEqual(["Date of birth: 1/2/1950"]);
    expect(
      searchCriteria([
        single("DOB", {
          mode: "range",
          range: { startDate: start, endDate: end },
        }),
      ]),
    ).toEqual(["Date of birth: 1/2/1950 – 12/31/1960"]);
    expect(
      searchCriteria([
        single("DOB", {
          mode: "single",
          singleDate: start,
          extendAfter: true,
        }),
      ]),
    ).toEqual(["Date of birth: 1/2/1950 or later"]);
  });

  it("formats a DateTime field as a date, not as its stored text", () => {
    const field: SearchField = {
      name: "originalRegDate",
      displayName: "Registration Date",
      compoundType: false,
      type: "DateTime",
      value: day("2004-03-05"),
    };
    expect(searchCriteria([field])).toEqual(["Registration date: 3/5/2004"]);
  });

  it("skips empty rows", () => {
    expect(
      searchCriteria([single("party", []), single("VRCNUM", undefined)]),
    ).toEqual([]);
  });
});
