import { searchLabels } from "~/lib/labelSearch";

const find = (labels: string[], text: string) =>
  searchLabels(labels, text, (l) => l).map((r) => r.item);

const bold = (label: string, text: string) => {
  const [hit] = searchLabels([label], text, (l) => l);
  return hit?.ranges.map(([a, b]) => label.slice(a, b));
};

const towns = ["BRIGHTON", "EAST ROCHESTER", "GREECE", "ROCHESTER"];

const districts = [
  "ROCHESTER LD 17 ED 50",
  "ROCHESTER LD 17 ED 5",
  "ROCHESTER LD 5 ED 17",
  "EAST ROCHESTER LD 1 ED 2",
  "BRIGHTON LD 2 ED 3",
];

describe("searchLabels", () => {
  it("returns every item, in order, for an empty search", () => {
    expect(find(towns, "")).toEqual(towns);
    expect(find(towns, "  ")).toEqual(towns);
  });

  it("lists labels that start with a typed word first", () => {
    expect(find(towns, "roc")).toEqual(["ROCHESTER", "EAST ROCHESTER"]);
  });

  it("matches typed words in any order, each starting a different word", () => {
    expect(find(towns, "e roc")).toEqual(["EAST ROCHESTER"]);
    expect(find(towns, "roc e")).toEqual(["EAST ROCHESTER"]);
    expect(find(["ROCHESTER"], "roc roc")).toEqual([]);
  });

  it("never matches inside a word", () => {
    expect(find(towns, "ochester")).toEqual([]);
    expect(find(towns, "ast")).toEqual([]);
  });

  it("puts whole numbers first: 5 lists ED 5 before ED 50", () => {
    expect(find(districts, "rochester 17 5")).toEqual([
      "ROCHESTER LD 17 ED 5",
      "ROCHESTER LD 5 ED 17",
      "ROCHESTER LD 17 ED 50",
    ]);
  });

  it("reads bare numbers as LD then ED, with the other order after", () => {
    expect(find(districts, "5 17")).toEqual([
      "ROCHESTER LD 5 ED 17",
      "ROCHESTER LD 17 ED 5",
      "ROCHESTER LD 17 ED 50",
    ]);
  });

  it.each(["ld 17 ed 5", "l17 e5", "ed 5 ld 17", "e5 l17"])(
    "takes %j to say which number is which",
    (typed) => {
      expect(find(districts, typed)).toEqual([
        "ROCHESTER LD 17 ED 5",
        "ROCHESTER LD 17 ED 50",
      ]);
    },
  );

  it("never empties the list on the way to a district search", () => {
    const typed = "roch ld 17 ed 5";
    for (let n = 1; n <= typed.length; n++) {
      expect(find(districts, typed.slice(0, n))).not.toEqual([]);
    }
    expect(find(districts, "roch ld ed")).not.toEqual([]);
    expect(find(districts, "roc l")).not.toEqual([]);
  });

  it("ignores ld and ed in a list of bare numbers", () => {
    const numbers = ["All districts", "1", "17", "170"];
    for (const typed of ["l", "ld", "ld ", "ed"])
      expect(find(numbers, typed)).toEqual(["1", "17", "170"]);
    for (const typed of ["17", "ld 17", "l17", "ed 17"])
      expect(find(numbers, typed)).toEqual(["17", "170"]);
    expect(find(numbers, "ld 9")).toEqual([]);
    expect(find(numbers, "ld 1 ed 7")).toEqual([]);
    expect(find(["—"], "ld")).toEqual([]);
    expect(bold("17", "ld 17")).toEqual(["17"]);
  });

  it("finds a district by its number with or without leading zeros", () => {
    const padded = ["40", "04", "004", "14", "00"];
    expect(find(padded, "4")).toEqual(["04", "004", "40"]);
    expect(find(padded, "ld 4")).toEqual(["04", "004", "40"]);
    expect(find(padded, "04")).toEqual(["04"]);
    expect(find(padded, "0")).toEqual(["04", "004", "00"]);
    expect(find(["ROCHESTER LD 04 ED 012"], "roc 4 12")).toHaveLength(1);
    expect(bold("04", "4")).toEqual(["04"]);
    // Not in a voter count, where it is no number of its own.
    expect(find(["GREECE (1,004)"], "4")).toEqual([]);
  });

  it("bolds the matched part of each word, and the LD or ED with its number", () => {
    expect(bold("EAST ROCHESTER", "roc e")).toEqual(["E", "ROC"]);
    expect(bold("ROCHESTER LD 17 ED 5", "l17 e5")).toEqual(["LD 17", "ED 5"]);
  });

  it("ignores apostrophes, and bolds across them", () => {
    expect(bold("O'BRIEN STREET", "obr")).toEqual(["O'BR"]);
  });

  describe("labels with more than a place in them", () => {
    const spellings = ["ROCHESTER (12,345)", "ROCHESTR (17)"];
    const users = ["Jane Doe (jane.doe@example.org)", "sam.lee@example.org"];

    it.each([
      ["12", ["ROCHESTER (12,345)"]],
      ["12,345", ["ROCHESTER (12,345)"]],
      ["roch 17", ["ROCHESTR (17)"]],
    ])("finds a voter count: %j", (typed, expected) => {
      expect(find(spellings, typed)).toEqual(expected);
    });

    it.each([
      ["jane.doe@ex", ["Jane Doe (jane.doe@example.org)"]],
      ["sam.lee@example.org", ["sam.lee@example.org"]],
      ["example", ["Jane Doe (jane.doe@example.org)", "sam.lee@example.org"]],
      ["lee", ["sam.lee@example.org"]],
    ])("finds an email: %j", (typed, expected) => {
      expect(find(users, typed)).toEqual(expected);
    });
  });
});
