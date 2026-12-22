import { act, renderHook } from "@testing-library/react";
import { useLocalSearchState } from "~/lib/useSearchState";
import type { SearchField, SearchFieldValue } from "~/types/searchFields";
import {
  findBaseSearchFieldByName,
  findCompoundSearchFieldByName,
} from "~/__tests__/utils/searchTestUtils";

const valueOf = (row: SearchField | undefined): SearchFieldValue =>
  row && !row.compoundType ? row.value : undefined;

const setup = () => {
  const hook = renderHook(() => useLocalSearchState());
  act(() =>
    hook.result.current.setSearchRowsDirect([
      { ...findBaseSearchFieldByName("DOB")!, id: "dob" },
      { ...findCompoundSearchFieldByName("name")!, id: "name" },
      { ...findBaseSearchFieldByName("VRCNUM")!, id: "vrcnum" },
    ]),
  );
  return hook;
};

describe("useLocalSearchState changeValue", () => {
  it("keeps a chosen date of birth as a Date when other criteria are edited", () => {
    const { result } = setup();
    const singleDate = new Date(1980, 5, 15);
    const startDate = new Date(1970, 0, 1);
    const endDate = new Date(1990, 11, 31);
    act(() =>
      result.current.changeValue(0, {
        mode: "single",
        singleDate,
        range: { startDate, endDate },
      }),
    );

    act(() => result.current.changeValue(1, ["SMITH"], 1)); // compound row
    act(() => result.current.changeValue(2, ["123"])); // simple row

    expect(valueOf(result.current.searchRows[0])).toMatchObject({
      mode: "single",
      singleDate,
      range: { startDate, endDate },
    });
    expect(valueOf(result.current.searchRows[2])).toEqual(["123"]);
  });

  it("changes only the edited part of a compound row and leaves the previous state alone", () => {
    const { result } = setup();
    act(() => result.current.changeValue(1, ["JANE"], 0));
    const before = result.current.searchRows;

    act(() => result.current.changeValue(1, ["SMITH"], 1));

    const fieldValues = (row: SearchField | undefined) =>
      row?.compoundType ? row.fields.map((field) => field.value) : undefined;
    expect(fieldValues(result.current.searchRows[1])?.slice(0, 2)).toEqual([
      ["JANE"],
      ["SMITH"],
    ]);
    expect(fieldValues(before[1])?.[1]).not.toEqual(["SMITH"]);
  });
});

it("leaves no rows after the last one is removed", () => {
  const { result } = renderHook(() =>
    useLocalSearchState([
      { ...findBaseSearchFieldByName("party")!, id: "party" },
    ]),
  );
  act(() => result.current.removeSearchRow(0));
  expect(result.current.searchRows).toEqual([]);
});
