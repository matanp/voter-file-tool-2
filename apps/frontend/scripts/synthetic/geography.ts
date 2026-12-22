/**
 * Geography for the `small` synthetic profile: four Monroe towns, five legislative districts (LDs).
 *
 * Town codes and names come from monroeTownCodes.ts, which the app hard-codes. LD, ED, AD, SD, CD
 * and county LD numbers are shaped like the real, public districts but are not authoritative: they
 * exist so the app's filters, crosswalk lookups and residency rule have something realistic to work
 * on. No people here.
 *
 * ED sizes and party shares are invented round numbers, uneven on purpose like the real county: one
 * big ED, two tiny ones with few candidates, and towns that lean differently.
 *
 * Each ED also records the scenario it carries (a missing committee, a crosswalk-only ED, ...), so
 * the generator and the docs read one table.
 */

export type PostalCity = {
  city: string;
  zip: string;
  /** Relative share of the ED's voters with this postal city. */
  weight: number;
};

export type ElectionDistrict = {
  ed: number;
  assemblyDistrict: string;
  senateDistrict: string;
  congressionalDistrict: string;
  countyLegDistrict: string;
  /** CC_WD_Village: a Rochester quadrant, a Greece ward, a village code, or "00". */
  villageWard: string;
  postalCities: PostalCity[];
  /** Voters living here. 0 for a crosswalk-only ED. */
  voters: number;
  /** How many of them share one apartment building. */
  apartmentBuildingVoters?: number;
  /** Has a CommitteeList in the active term. */
  committee: boolean;
  /** Has a CommitteeList in the past term too (defaults to `committee`). */
  pastCommittee?: boolean;
  /** "row": a normal crosswalk row; "none": no row; "emptyAd": a row with an empty AD. */
  crosswalk: "row" | "none" | "emptyAd";
  /** Why this ED is unusual, for people reading the data. */
  scenario?: string;
};

/** Percent of voters in each big party; the minor parties share the rest. */
export type PartyShares = { DEM: number; BLK: number; REP: number };

export type LegDistrict = {
  townCode: string;
  cityTown: string;
  ld: number;
  partyShares: PartyShares;
  eds: ElectionDistrict[];
};

type EdDefaults = Omit<
  ElectionDistrict,
  "ed" | "voters" | "committee" | "crosswalk"
> &
  Partial<Pick<ElectionDistrict, "committee" | "crosswalk">>;
type UnsizedEd = Omit<ElectionDistrict, "voters">;

/** Gives each ED its number of voters, in order. */
function sized(voters: number[], unsized: UnsizedEd[]): ElectionDistrict[] {
  if (voters.length !== unsized.length)
    throw new Error(`${voters.length} sizes for ${unsized.length} EDs`);
  return unsized.map((ed, i) => ({ ...ed, voters: voters[i]! }));
}

/** Builds EDs `from..to` sharing defaults, with per-ED overrides. */
function eds(
  from: number,
  to: number,
  defaults: EdDefaults,
  overrides: Record<number, Partial<UnsizedEd>> = {},
): UnsizedEd[] {
  const out: UnsizedEd[] = [];
  for (let ed = from; ed <= to; ed++) {
    out.push({
      committee: true,
      crosswalk: "row",
      ...defaults,
      ed,
      ...overrides[ed],
    });
  }
  return out;
}

const ROCHESTER_14609: PostalCity = {
  city: "ROCHESTER",
  zip: "14609",
  weight: 3,
};
const ROCHESTER_14621: PostalCity = {
  city: "ROCHESTER",
  zip: "14621",
  weight: 2,
};
const ROCHESTER_14608: PostalCity = {
  city: "ROCHESTER",
  zip: "14608",
  weight: 2,
};
const ROCHESTER_14611: PostalCity = {
  city: "ROCHESTER",
  zip: "14611",
  weight: 3,
};
const ROCHESTER_14612: PostalCity = {
  city: "ROCHESTER",
  zip: "14612",
  weight: 3,
};
const ROCHESTER_14626: PostalCity = {
  city: "ROCHESTER",
  zip: "14626",
  weight: 2,
};
const PENFIELD_14526: PostalCity = {
  city: "PENFIELD",
  zip: "14526",
  weight: 6,
};
const WEBSTER_14580: PostalCity = { city: "WEBSTER", zip: "14580", weight: 3 };
const FAIRPORT_14450: PostalCity = {
  city: "FAIRPORT",
  zip: "14450",
  weight: 6,
};
const E_ROCHESTER_14445: PostalCity = {
  city: "E ROCHESTER",
  zip: "14445",
  weight: 2,
};

export const SMALL_GEOGRAPHY: LegDistrict[] = [
  {
    townCode: "080",
    cityTown: "ROCHESTER",
    ld: 17,
    partyShares: { DEM: 55, BLK: 32, REP: 10 },
    eds: sized(
      [350, 80, 1200, 120, 90, 60, 140, 100],
      [
        ...eds(
          1,
          5,
          {
            assemblyDistrict: "136",
            senateDistrict: "55",
            congressionalDistrict: "25",
            countyLegDistrict: "17",
            villageWard: "NE",
            postalCities: [ROCHESTER_14609, ROCHESTER_14621],
          },
          {
            3: {
              apartmentBuildingVoters: 60,
              scenario:
                "A big ED (12 pages of record search) with one large apartment building",
            },
          },
        ),
        ...eds(6, 8, {
          assemblyDistrict: "138",
          senateDistrict: "55",
          congressionalDistrict: "25",
          countyLegDistrict: "17",
          villageWard: "E",
          postalCities: [ROCHESTER_14609],
        }),
      ],
    ),
  },
  {
    townCode: "080",
    cityTown: "ROCHESTER",
    ld: 25,
    partyShares: { DEM: 65, BLK: 26, REP: 6 },
    eds: sized(
      [110, 150, 15, 50, 400, 70],
      [
        ...eds(
          1,
          3,
          {
            assemblyDistrict: "137",
            senateDistrict: "56",
            congressionalDistrict: "25",
            countyLegDistrict: "25",
            villageWard: "S",
            postalCities: [ROCHESTER_14608, ROCHESTER_14611],
          },
          {
            3: { scenario: "A tiny ED with few candidates" },
          },
        ),
        ...eds(
          4,
          6,
          {
            assemblyDistrict: "138",
            senateDistrict: "55",
            congressionalDistrict: "25",
            countyLegDistrict: "25",
            villageWard: "NW",
            postalCities: [ROCHESTER_14611],
          },
          {
            6: {
              crosswalk: "emptyAd",
              scenario:
                "Committee whose crosswalk row has an empty AD: every candidate hits the AD hard stop",
            },
          },
        ),
      ],
    ),
  },
  {
    townCode: "060",
    cityTown: "PENFIELD",
    ld: 57,
    partyShares: { DEM: 35, BLK: 32, REP: 30 },
    eds: sized(
      [130, 300, 90, 60, 140, 50, 120, 80, 0, 0],
      [
        ...eds(
          1,
          8,
          {
            assemblyDistrict: "135",
            senateDistrict: "55",
            congressionalDistrict: "25",
            countyLegDistrict: "09",
            villageWard: "00",
            postalCities: [PENFIELD_14526],
          },
          {
            5: { countyLegDistrict: "14" },
            6: {
              countyLegDistrict: "14",
              postalCities: [PENFIELD_14526, FAIRPORT_14450],
            },
            7: {
              countyLegDistrict: "15",
              postalCities: [PENFIELD_14526, WEBSTER_14580],
              scenario: "Postal city WEBSTER for Penfield voters",
            },
            8: { countyLegDistrict: "15", postalCities: [WEBSTER_14580] },
          },
        ),
        ...eds(
          9,
          10,
          {
            assemblyDistrict: "135",
            senateDistrict: "55",
            congressionalDistrict: "25",
            countyLegDistrict: "15",
            villageWard: "00",
            postalCities: [PENFIELD_14526],
          },
          {
            9: {
              scenario: "Crosswalk-only ED with a committee but no voters",
              pastCommittee: false,
            },
            10: {
              committee: false,
              scenario: "Crosswalk-only ED: no voters, no committee",
            },
          },
        ),
      ],
    ),
  },
  {
    townCode: "025",
    cityTown: "GREECE",
    ld: 50,
    partyShares: { DEM: 33, BLK: 33, REP: 31 },
    eds: sized(
      [450, 100, 60, 140, 18, 90, 110, 120],
      eds(
        1,
        8,
        {
          assemblyDistrict: "134",
          senateDistrict: "56",
          congressionalDistrict: "25",
          countyLegDistrict: "01",
          villageWard: "01",
          postalCities: [ROCHESTER_14612, ROCHESTER_14626],
        },
        {
          3: { villageWard: "02" },
          4: { villageWard: "02" },
          5: {
            villageWard: "03",
            countyLegDistrict: "04",
            scenario: "A tiny ED with very few candidates",
          },
          6: { villageWard: "03", countyLegDistrict: "04" },
          7: {
            villageWard: "04",
            countyLegDistrict: "04",
            crosswalk: "none",
            scenario: "Committee with no crosswalk row",
          },
          8: {
            villageWard: "04",
            countyLegDistrict: "04",
            committee: false,
            pastCommittee: true,
            scenario:
              "Voters but no committee in the active term (a missing committee)",
          },
        },
      ),
    ),
  },
  {
    townCode: "065",
    cityTown: "PERINTON",
    ld: 58,
    partyShares: { DEM: 37, BLK: 31, REP: 29 },
    eds: sized(
      [350, 75, 130, 55, 90, 140],
      eds(
        1,
        6,
        {
          assemblyDistrict: "135",
          senateDistrict: "55",
          congressionalDistrict: "25",
          countyLegDistrict: "05",
          villageWard: "FP",
          postalCities: [FAIRPORT_14450],
        },
        {
          4: { villageWard: "00", countyLegDistrict: "11" },
          5: {
            villageWard: "00",
            countyLegDistrict: "11",
            postalCities: [FAIRPORT_14450, E_ROCHESTER_14445],
          },
          6: {
            villageWard: "00",
            countyLegDistrict: "11",
            committee: false,
            pastCommittee: false,
            postalCities: [FAIRPORT_14450, E_ROCHESTER_14445],
            scenario:
              "Voters but no committee in either term; abbreviated postal city E ROCHESTER",
          },
        },
      ),
    ),
  },
];

export type LtedRef = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

export function ltedKey(lted: LtedRef): string {
  return `${lted.cityTown}/${lted.legDistrict}/${lted.electionDistrict}`;
}
