import {
  addressFinder,
  parseAddressPoints,
  type AddressPoints,
} from "~/lib/boundaries/addressPoints";

const file = (points: AddressPoints["points"]): AddressPoints => ({
  crs: "EPSG:26918",
  points,
});

describe("addressFinder", () => {
  it("matches streets however the words are written", () => {
    const find = addressFinder(
      file([
        [12, "North Saint Paul Street", "14604", 1, 1],
        [7, "Winton Road South", "14618", 2, 2],
        [9, "O'Brien-Smith Lane", "14618", 3, 3],
      ]),
    );
    expect(find(12, "N ST PAUL ST", "14604")).toEqual([1, 1]);
    expect(find(7, " winton  rd S.", "14618")).toEqual([2, 2]);
    expect(find(9, "OBRIEN SMITH LN", "14618")).toEqual([3, 3]);
  });

  it("doesn't guess at another number or street", () => {
    const find = addressFinder(file([[12, "Main Street", "14604", 1, 1]]));
    expect(find(14, "MAIN ST", "14604")).toBeNull();
    expect(find(12, "MAPLE ST", "14604")).toBeNull();
  });

  it("prefers the matching ZIP", () => {
    const find = addressFinder(
      file([
        [12, "Main Street", "14604", 0, 0],
        [12, "Main Street", "14420", 9000, 0],
      ]),
    );
    expect(find(12, "MAIN ST", "14420")).toEqual([9000, 0]);
  });

  it("does without the ZIP only when the address is in one place", () => {
    const near = addressFinder(
      file([
        [12, "Main Street", "14604", 0, 0],
        [12, "Main Street", "14605", 100, 100],
      ]),
    );
    expect(near(12, "MAIN ST", "14699")).toEqual([0, 0]);
    expect(near(12, "MAIN ST", null)).toEqual([0, 0]);

    const far = addressFinder(
      file([
        [12, "Main Street", "14604", 0, 0],
        [12, "Main Street", "14420", 0, 9000],
      ]),
    );
    expect(far(12, "MAIN ST", "14699")).toBeNull();
  });
});

describe("parseAddressPoints", () => {
  it("accepts a built file", () => {
    const built = file([[12, "Main Street", "", 1.5, 2.5]]);
    expect(parseAddressPoints(JSON.parse(JSON.stringify(built)))).toEqual(
      built,
    );
  });

  it.each([
    null,
    { crs: "EPSG:4326", points: [[12, "Main Street", "14604", 1, 1]] },
    { crs: "EPSG:26918", points: [] },
    { crs: "EPSG:26918", points: [["12", "Main Street", "14604", 1, 1]] },
  ])("rejects %j", (raw) => {
    expect(() => parseAddressPoints(raw)).toThrow(
      "Not a valid address points file",
    );
  });
});
