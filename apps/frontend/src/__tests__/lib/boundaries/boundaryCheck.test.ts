import type { AddressPoints } from "~/lib/boundaries/addressPoints";
import {
  checkBoundaryFile,
  checkVoters,
  compareCommittees,
  type VoterGroup,
} from "~/lib/boundaries/boundaryCheck";
import {
  areaKey,
  parseBoundaryFile,
  type BoundaryFile,
} from "~/lib/boundaries/boundaryFile";
import small from "~/__tests__/fixtures/boundaries/small.json";

const VOTERS_PER_ED = 100;

function fixture(change: (file: BoundaryFile) => void = () => undefined) {
  const file = JSON.parse(JSON.stringify(small)) as BoundaryFile;
  change(file);
  return parseBoundaryFile(file);
}

const committees = Object.entries(small.eds).map(([code, { town }]) => ({
  cityTown: town,
  legDistrict: Math.floor(Number(code) / 1000),
  electionDistrict: Number(code) % 1000,
}));

/** One address at each ED's label point; the ED's code is its house number. */
const addressPoints: AddressPoints = {
  crs: "EPSG:26918",
  points: Object.entries(small.eds).map(([code, { c }]) => [
    Number(code),
    "Test Street",
    "14600",
    small.origin[0]! + c[0]!,
    small.origin[1]! - c[1]!,
  ]),
};

const group = (
  address: number | null,
  recordedEd: number,
  voters = VOTERS_PER_ED,
): VoterGroup => ({
  houseNum: address,
  street: "TEST ST",
  zipCode: "14600",
  L_T: String(Math.floor(recordedEd / 1000)),
  electionDistrict: recordedEd % 1000,
  voters,
});
const everyoneAtHome = Object.keys(small.eds).map((code) =>
  group(Number(code), Number(code)),
);

function problems(
  file: BoundaryFile,
  { groups = everyoneAtHome, inTerm = committees } = {},
) {
  const db = {
    committeeList: { findMany: () => Promise.resolve(inTerm) },
    voterRecord: {
      groupBy: () =>
        Promise.resolve(
          groups.map(({ voters, ...rest }) => ({
            ...rest,
            _count: { _all: voters },
          })),
        ),
    },
  } as unknown as Parameters<typeof checkBoundaryFile>[0];
  return checkBoundaryFile(db, { termId: "term", file, addressPoints }).then(
    (check) => check.problems,
  );
}

describe("checkBoundaryFile", () => {
  it("passes a file that matches the term and its voters", async () => {
    await expect(problems(fixture())).resolves.toEqual([]);
  });

  it("refuses when an ED is missing from the file", async () => {
    const inTerm = [
      ...committees,
      { cityTown: "GREECE", legDistrict: 50, electionDistrict: 4 },
    ];
    await expect(problems(fixture(), { inTerm })).resolves.toEqual([
      "1 of the term's EDs aren't in the file: 50004",
    ]);
  });

  it("refuses when the file has an ED the term doesn't", async () => {
    const inTerm = committees.slice(1);
    await expect(problems(fixture(), { inTerm })).resolves.toEqual([
      "1 of the file's EDs aren't in the term: 1001",
    ]);
  });

  it("refuses when a town differs, or a number is used in two towns", async () => {
    const moved = committees.map((committee, i) =>
      i === 0 ? { ...committee, cityTown: "GREECE" } : committee,
    );
    const both = [...committees, { ...committees[0]!, cityTown: "GREECE" }];
    for (const inTerm of [moved, both]) {
      await expect(problems(fixture(), { inTerm })).resolves.toEqual([
        "1 EDs are under another town: 1001",
      ]);
    }
  });

  it("refuses moved boundaries that keep every ED number and town", async () => {
    const file = fixture(({ eds }) => {
      [eds["50001"]!.d, eds["50002"]!.d] = [eds["50002"]!.d, eds["50001"]!.d];
    });
    expect(compareCommittees(file, committees)).toEqual({
      missing: [],
      extra: [],
      wrongTown: [],
    });
    await expect(problems(file)).resolves.toEqual([
      "Only 400 of 600 placed voters are in the ED on their record; the check needs 99%",
    ]);
  });

  it("needs 99% of placed voters in their ED", async () => {
    const withStrays = (strays: number) => ({
      groups: [group(1001, 1001, 1000 - strays), group(1001, 1002, strays)],
    });
    await expect(problems(fixture(), withStrays(10))).resolves.toEqual([]);
    await expect(problems(fixture(), withStrays(11))).resolves.toHaveLength(1);
  });

  it("needs 90% of voters placed", async () => {
    const withUnknown = (unknown: number) => ({
      groups: [group(1001, 1001, 1000 - unknown), group(999, 1001, unknown)],
    });
    await expect(problems(fixture(), withUnknown(100))).resolves.toEqual([]);
    await expect(problems(fixture(), withUnknown(101))).resolves.toEqual([
      "Only 899 of 1000 voters could be placed; the check needs 90%",
    ]);
  });

  it("refuses when there are no voters", async () => {
    await expect(problems(fixture(), { groups: [] })).resolves.toHaveLength(1);
  });
});

describe("checkVoters", () => {
  it("counts by the ED on the record, and an ED the file lacks as outside", () => {
    const groups = [
      group(1001, 1001),
      group(1001, 1002, 3),
      group(1001, 9999, 2),
    ];
    expect(checkVoters(fixture(), addressPoints, groups)).toEqual({
      voters: 105,
      placed: 105,
      inside: 100,
      eds: [
        { code: 1001, placed: 100, outside: 0 },
        { code: 1002, placed: 3, outside: 3 },
        { code: 9999, placed: 2, outside: 2 },
      ],
    });
  });

  it("can't place a voter with no address or no ED", () => {
    const groups = [
      group(null, 1001),
      { ...group(1001, 1001), street: null },
      { ...group(1001, 1001), L_T: null },
      { ...group(1001, 1001), electionDistrict: null },
    ];
    expect(checkVoters(fixture(), addressPoints, groups)).toMatchObject({
      voters: 400,
      placed: 0,
    });
  });

  it("treats a hole as outside and a second part as inside", () => {
    const hole = "M400 400l200 0l0 200l-200 0z";
    const farPart = "M4000 1000l1000 0l0 1000l-1000 0z";
    const file = fixture(({ eds }) => (eds["1001"]!.d += hole + farPart));
    const inside = (address: number) =>
      checkVoters(file, addressPoints, [group(address, 1001, 1)]).inside;
    expect(inside(1001)).toBe(0);
    expect(inside(50003)).toBe(1);
  });
});

it("matches a town with no LDs, whose EDs the file and voters number from 000", async () => {
  const file = fixture((f) => {
    const outline = f.eds["1001"]!;
    f.eds["3"] = { ...outline, town: "WHEATLAND" };
    f.towns.WHEATLAND = f.towns.ROCHESTER!;
    f.areas["WHEATLAND|0"] = f.areas["ROCHESTER|1"]!;
  });
  const inTerm = [
    ...committees,
    { cityTown: "WHEATLAND", legDistrict: -1, electionDistrict: 3 },
  ];
  expect(compareCommittees(file, inTerm)).toEqual({
    missing: [],
    extra: [],
    wrongTown: [],
  });
  expect(file.areas[areaKey("WHEATLAND", -1)]).toBeDefined();
});
