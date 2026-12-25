/**
 * The discrepancy comparison takes the canonical `claimed` object — named, already-mapped
 * fields — and compares each against its voter-file counterpart.
 */
import { findDiscrepancies } from "~/app/api/lib/utils";
import type { RosterClaimedVoter } from "~/app/api/admin/bulkLoadCommittees/rosterFormats/types";
import { createMockVoterRecord } from "../../utils/testUtils";

const VOTER = createMockVoterRecord({
  VRCNUM: "VRC001",
  firstName: "JOHN",
  middleInitial: "Q",
  lastName: "DOE",
  houseNum: 123,
  street: "MAIN ST",
  apartment: null,
  city: "TESTVILLE",
  state: "NY",
  zipCode: "14604",
});

const MATCHING_CLAIM: RosterClaimedVoter = {
  name: "JOHN Q DOE",
  address1: "123 MAIN ST",
  city: "TESTVILLE",
  state: "NY",
  zip: "14604",
};

describe("findDiscrepancies", () => {
  it("finds nothing when every claimed field matches the voter file", () => {
    expect(findDiscrepancies(MATCHING_CLAIM, VOTER)).toEqual({});
  });

  it("matches a half address, which the roster writes as 1/2 and the voter file as -1", () => {
    expect(
      findDiscrepancies(
        { ...MATCHING_CLAIM, address1: "123 1/2 MAIN ST" },
        createMockVoterRecord({ ...VOTER, halfAddress: "-1" }),
      ),
    ).toEqual({});
  });

  it("matches on the street alone when the voter has no house number", () => {
    expect(
      findDiscrepancies(
        { ...MATCHING_CLAIM, address1: "MAIN ST" },
        createMockVoterRecord({ ...VOTER, houseNum: null }),
      ),
    ).toEqual({});
  });

  it.each(["123 MAIN ST LOT 5", "123 MAIN ST APT LOT 5"])(
    "matches a stored LOT 5 apartment written as %p",
    (address1) => {
      expect(
        findDiscrepancies(
          { ...MATCHING_CLAIM, address1 },
          createMockVoterRecord({ ...VOTER, apartment: "LOT 5" }),
        ),
      ).toEqual({});
    },
  );

  it("still reports a different apartment", () => {
    expect(
      findDiscrepancies(
        { ...MATCHING_CLAIM, address1: "123 MAIN ST APT LOT 6" },
        createMockVoterRecord({ ...VOTER, apartment: "LOT 5" }),
      ),
    ).toEqual({
      "res address1": {
        incoming: "123 MAIN ST APT LOT 6",
        existing: "123 MAIN ST LOT 5",
      },
    });
  });

  it("stores each disagreeing field under its existing discrepancy key", () => {
    const discrepancies = findDiscrepancies(
      {
        name: "JANE Q DOE",
        address1: "999 OTHER ST",
        city: "ELSEWHERE",
        state: "CA",
        zip: "90210",
      },
      VOTER,
    );

    expect(discrepancies).toEqual({
      name: { incoming: "JANE Q DOE", existing: "JOHN Q DOE" },
      "res address1": { incoming: "999 OTHER ST", existing: "123 MAIN ST" },
      "res city": { incoming: "ELSEWHERE", existing: "TESTVILLE" },
      "res state": { incoming: "CA", existing: "NY" },
      "res zip": { incoming: "90210", existing: "14604" },
    });
  });

  it("collapses runs of whitespace in the claimed value before comparing", () => {
    expect(
      findDiscrepancies(
        { ...MATCHING_CLAIM, name: "  JOHN   Q  DOE " },
        VOTER,
      ),
    ).toEqual({});
  });

  it("reports an empty claimed field against the voter file value", () => {
    expect(findDiscrepancies({ ...MATCHING_CLAIM, city: "" }, VOTER)).toEqual({
      "res city": { incoming: "", existing: "TESTVILLE" },
    });
  });

  describe("name suffix", () => {
    const SUFFIXED_VOTER = createMockVoterRecord({
      ...VOTER,
      suffixName: "JR",
    });

    it("matches a roster name that ends in the voter's suffix", () => {
      expect(
        findDiscrepancies(
          { ...MATCHING_CLAIM, name: "JOHN Q DOE JR" },
          SUFFIXED_VOTER,
        ),
      ).toEqual({});
    });

    it("ignores case, a trailing period and extra whitespace", () => {
      expect(
        findDiscrepancies(
          { ...MATCHING_CLAIM, name: " John  q Doe Jr. " },
          SUFFIXED_VOTER,
        ),
      ).toEqual({});
    });

    it("ignores a trailing period on the voter's suffix", () => {
      expect(
        findDiscrepancies(
          { ...MATCHING_CLAIM, name: "JOHN Q DOE JR" },
          createMockVoterRecord({ ...SUFFIXED_VOTER, suffixName: "JR." }),
        ),
      ).toEqual({});
    });

    it("compares a voter with a null suffix by name alone", () => {
      expect(
        findDiscrepancies(
          MATCHING_CLAIM,
          createMockVoterRecord({ ...VOTER, suffixName: null }),
        ),
      ).toEqual({});
    });

    it("still matches a roster name that leaves the suffix off", () => {
      expect(findDiscrepancies(MATCHING_CLAIM, SUFFIXED_VOTER)).toEqual({});
    });

    it("reports a different suffix, showing the voter's name with its suffix", () => {
      expect(
        findDiscrepancies(
          { ...MATCHING_CLAIM, name: "JOHN Q DOE SR" },
          SUFFIXED_VOTER,
        ),
      ).toEqual({
        name: { incoming: "JOHN Q DOE SR", existing: "JOHN Q DOE JR" },
      });
    });

    it("reports a suffix the voter file doesn't have", () => {
      expect(
        findDiscrepancies({ ...MATCHING_CLAIM, name: "JOHN Q DOE JR" }, VOTER),
      ).toEqual({
        name: { incoming: "JOHN Q DOE JR", existing: "JOHN Q DOE" },
      });
    });
  });

  it("compares only the five fields the import compares", () => {
    const discrepancies = findDiscrepancies(
      { ...MATCHING_CLAIM, name: "JANE Q DOE" },
      VOTER,
    );

    expect(Object.keys(discrepancies)).toEqual(["name"]);
  });
});
