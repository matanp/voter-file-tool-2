/** The query carries the picked days as they are, with a missing range end left open. */
import type { DATE_FIELDS } from "@voter-file-tool/shared-validators";
import { day } from "~/__tests__/utils/searchTestUtils";
import { SearchFieldProcessor } from "~/lib/searchFieldProcessor";
import type { BaseSearchField, DateOfBirthValue } from "~/types/searchFields";

const query = (value: DateOfBirthValue) => {
  const field: BaseSearchField = {
    name: "DOB" satisfies (typeof DATE_FIELDS)[number],
    displayName: "Date of Birth",
    compoundType: false,
    type: "DateOfBirth",
    value,
  };
  return SearchFieldProcessor.convertToQueryField(field);
};
const singleDate = day("1960-12-12");

describe("SearchFieldProcessor DOB query", () => {
  it("sends a single date as its calendar day", () => {
    expect(query({ mode: "single", singleDate })).toEqual({
      field: "DOB",
      values: ["1960-12-12"],
    });
  });

  it("sends range ends as their calendar days", () => {
    expect(
      query({
        mode: "range",
        range: { startDate: day("1960-12-10"), endDate: singleDate },
      }),
    ).toEqual({
      field: "DOB",
      range: { startDate: "1960-12-10", endDate: "1960-12-12" },
    });
  });

  it.each(["single", "range"] as const)(
    "sends no start for extend before in %s mode",
    (mode) => {
      expect(query({ mode, singleDate, extendBefore: true })).toEqual({
        field: "DOB",
        range: { startDate: null, endDate: "1960-12-12" },
      });
    },
  );

  it.each(["single", "range"] as const)(
    "sends no end for extend after in %s mode",
    (mode) => {
      expect(query({ mode, singleDate, extendAfter: true })).toEqual({
        field: "DOB",
        range: { startDate: "1960-12-12", endDate: null },
      });
    },
  );

  it("sends nothing for an extension with no date, or with both ends open", () => {
    expect(query({ mode: "range", extendBefore: true })).toBeNull();
    expect(
      query({
        mode: "single",
        singleDate,
        extendBefore: true,
        extendAfter: true,
      }),
    ).toBeNull();
  });
});
