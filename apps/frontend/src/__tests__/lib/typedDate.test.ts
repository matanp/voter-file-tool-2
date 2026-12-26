import { formatTypedDate, parseTypedDate } from "~/lib/typedDate";

/** Types `text` one character at a time at the end of the field, as the date field does. */
const typeInto = (text: string) =>
  [...text].reduce((shown, ch) => formatTypedDate(shown + ch, shown), "");

describe("formatTypedDate", () => {
  it.each([
    ["11032026", "11/03/2026"],
    ["11/3/2026", "11/03/2026"],
    ["1/9/2026", "01/09/2026"],
    ["9", "09/"],
    ["13", "01/3"],
    ["14", "01/04/"],
    ["11/4", "11/04/"],
    ["11/03/20261", "11/03/2026"],
    ["11-3-2026", "11/03/2026"],
  ])("types %j as %j", (typed, shown) => {
    expect(typeInto(typed)).toBe(shown);
  });

  it("leaves deleting, month names and a pasted ISO date alone", () => {
    expect(formatTypedDate("11/0", "11/03")).toBe("11/0");
    expect(formatTypedDate("Nov 3", "Nov ")).toBe("Nov 3");
    expect(formatTypedDate("2026-11-03", "")).toBe("2026-11-03");
  });
});

describe("parseTypedDate", () => {
  it.each([
    ["11/03/2026", new Date(2026, 10, 3)],
    ["11/3/2026", new Date(2026, 10, 3)],
    ["2026-11-03", new Date(2026, 10, 3)],
    ["Nov 3, 2026", new Date(2026, 10, 3)],
    ["November 3 2026", new Date(2026, 10, 3)],
  ])("reads %j", (text, date) => {
    expect(parseTypedDate(text)).toEqual(date);
  });

  it.each([
    "",
    "11/03/",
    "11/03/2",
    "11/03/202",
    "02/30/2026",
    "13/01/2026",
    "Nov 3",
  ])("reads no date from %j", (text) => {
    expect(parseTypedDate(text)).toBeNull();
    expect(parseTypedDate(text, true)).toBeNull();
  });

  it("reads a two-digit year only once the field is finished", () => {
    expect(parseTypedDate("11/3/26")).toBeNull();
    expect(parseTypedDate("11/3/26", true)).toEqual(new Date(2026, 10, 3));
  });
});
