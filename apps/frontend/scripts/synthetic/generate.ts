/**
 * Generates the synthetic dataset as plain data: voter-file rows (two BOE versions), terms,
 * committees, seats and memberships. Pure: the same seed gives the same output, and nothing reads
 * the clock. build.ts loads it.
 *
 * Every person is invented. VRCNUMs start with "99" (unused by the real county) and statevids with
 * "NY9999"; phones use the reserved 555-01xx range; emails use example.test.
 */

import { exampleVoterRecord } from "@voter-file-tool/voter-import-processor";

import {
  SMALL_GEOGRAPHY,
  ltedKey,
  type ElectionDistrict,
  type LegDistrict,
  type LtedRef,
  type PartyShares,
} from "./geography";
import { createRng, type Rng } from "./rng";
import {
  APARTMENT_PREFIXES,
  FEMALE_FIRST_NAMES,
  MALE_FIRST_NAMES,
  MIDDLE_INITIALS,
  STREET_STEMS,
  STREET_SUFFIXES,
  SURNAMES,
} from "./vocab";

export const GENERATOR_VERSION = 2;

export type VoterColumn = keyof typeof exampleVoterRecord;
/** One row of the 39-column BOE file, every value a string, in VOTER_COLUMNS order. */
export type VoterRow = Record<VoterColumn, string>;
export const VOTER_COLUMNS = Object.keys(exampleVoterRecord) as VoterColumn[];

/** The two BOE versions the build imports. */
export const IMPORT_YEAR = 2026;
export const FIRST_ENTRY = 1;
export const SECOND_ENTRY = 2;

export const TERMS = {
  past: {
    label: "2024-2026",
    startDate: "2024-07-01T12:00:00.000Z",
    endDate: "2026-06-30T12:00:00.000Z",
  },
  active: {
    label: "2026-2028",
    startDate: "2026-07-01T12:00:00.000Z",
    endDate: "2028-06-30T12:00:00.000Z",
  },
} as const;
export type TermKey = keyof typeof TERMS;

export const MAX_SEATS = 4;
export const REQUIRED_PARTY = "DEM";

export type CommitteeSpec = LtedRef & {
  term: TermKey;
  /** Per-seat LTED weight as a decimal string, or null for an incomplete Designation Weight. */
  ltedWeight: string | null;
  /** Seat numbers won by petition this term. */
  petitionedSeats: number[];
};

export type MembershipSpec = LtedRef & {
  term: TermKey;
  vrcnum: string;
  seatNumber: number;
  membershipType: "PETITIONED" | "APPOINTED";
  activatedAt: string;
  /** Why this member is here, when it's a scenario and not ordinary fill. */
  scenario?: string;
};

export type CrosswalkSpec = LtedRef & {
  stateAssemblyDistrict: string;
  stateSenateDistrict: string;
  congressionalDistrict: string;
  countyLegDistrict: string;
};

export type Dataset = {
  seed: number;
  version: number;
  firstEntry: VoterRow[];
  secondEntry: VoterRow[];
  crosswalk: CrosswalkSpec[];
  committees: CommitteeSpec[];
  memberships: MembershipSpec[];
  /** VRCNUMs of active-term members the second file changes, so the BOE flagging run flags them. */
  flaggedMembers: {
    vrcnum: string;
    change: "dropped" | "partyChange" | "movedOutOfAd";
  }[];
};

/* ------------------------------------------------------------------ *
 * Voters
 * ------------------------------------------------------------------ */

/** The minor parties, about the same everywhere. The big three vary by LD (see geography.ts). */
const MINOR_PARTY_WEIGHTS = {
  CON: 1.7,
  WOR: 0.5,
  OTH: 0.4,
  IND: 0.05,
  LBT: 0.05,
  WEP: 0.05,
  GRE: 0.05,
} as const;
type Party = keyof PartyShares | keyof typeof MINOR_PARTY_WEIGHTS;
const ALL_PARTIES: Party[] = [
  "DEM",
  "BLK",
  "REP",
  ...(Object.keys(MINOR_PARTY_WEIGHTS) as (keyof typeof MINOR_PARTY_WEIGHTS)[]),
];

const GENDER_WEIGHTS = { F: 53, M: 46, U: 0.4, X: 0.4, I: 0.1 } as const;
const ALL_GENDERS = Object.keys(
  GENDER_WEIGHTS,
) as (keyof typeof GENDER_WEIGHTS)[];
const SUFFIXES = ["JR", "SR", "II", "III", "IV", "V"] as const;

/** mm/dd/yyyy, the BOE file's date format. */
function boeDate(year: number, month: number, day: number): string {
  return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/${year}`;
}

function randomDate(
  rng: Rng,
  fromYear: number,
  toYear: number,
): { y: number; m: number; d: number } {
  return { y: rng.int(fromYear, toYear), m: rng.int(1, 12), d: rng.int(1, 28) };
}

type Household = {
  surname: string;
  houseNum: string;
  street: string;
  apartment: string;
  postal: { city: string; zip: string };
  zipSuffix: string;
};

type Place = { ld: LegDistrict; ed: ElectionDistrict };

function makeHousehold(
  rng: Rng,
  ed: ElectionDistrict,
  streets: string[],
): Household {
  const postal = rng.pick(
    ed.postalCities.flatMap((p) => Array.from({ length: p.weight }, () => p)),
  );
  return {
    surname: rng.pick(SURNAMES),
    houseNum: String(rng.int(1, 2400)),
    street: rng.pick(streets),
    apartment: rng.chance(0.1)
      ? `${rng.pick(APARTMENT_PREFIXES)} ${rng.int(1, 40)}`
      : "",
    postal: { city: postal.city, zip: postal.zip },
    zipSuffix: rng.chance(0.45) ? String(rng.int(1000, 9999)) : "",
  };
}

function placeColumns(place: Place) {
  const { ld, ed } = place;
  return {
    L_T: String(ld.ld),
    electionDistrict: String(ed.ed),
    countyLegDistrict: ed.countyLegDistrict,
    stateAssmblyDistrict: ed.assemblyDistrict,
    stateSenateDistrict: ed.senateDistrict,
    congressionalDistrict: ed.congressionalDistrict,
    CC_WD_Village: ed.villageWard,
    townCode: ld.townCode,
  };
}

function addressColumns(h: Household) {
  return {
    houseNum: h.houseNum,
    street: h.street,
    apartment: h.apartment,
    city: h.postal.city,
    state: "NY",
    zipCode: h.postal.zip,
    zipSuffix: h.zipSuffix,
  };
}

class VoterFactory {
  private nextVrc = 1000;
  private nextStatevid = 1;

  constructor(private readonly rng: Rng) {}

  vrcnum(): string {
    this.nextVrc += this.rng.int(1, 97);
    return `99${String(this.nextVrc).padStart(7, "0")}`;
  }

  statevid(): string {
    return `NY9999${String(this.nextStatevid++).padStart(14, "0")}`;
  }

  voter(place: Place, h: Household, surname = h.surname): VoterRow {
    const rng = this.rng;
    const gender = rng.weighted(GENDER_WEIGHTS);
    const firstName =
      gender === "F"
        ? rng.pick(FEMALE_FIRST_NAMES)
        : gender === "M"
          ? rng.pick(MALE_FIRST_NAMES)
          : rng.pick([...FEMALE_FIRST_NAMES, ...MALE_FIRST_NAMES]);
    const dob = randomDate(rng, 1938, 2007);
    const reg = randomDate(rng, Math.max(dob.y + 18, 1960), 2025);
    const updated = randomDate(rng, Math.max(reg.y, 2018), 2025);
    const hasPhone = rng.chance(0.63);
    const hasEmail = rng.chance(0.28);
    const hasMailing = rng.chance(0.02);
    return {
      VRCNUM: this.vrcnum(),
      lastName: surname,
      firstName,
      middleInitial: rng.chance(0.7) ? rng.pick(MIDDLE_INITIALS) : "",
      suffixName: gender === "M" && rng.chance(0.03) ? rng.pick(SUFFIXES) : "",
      ...addressColumns(h),
      halfAddress: "",
      resAddrLine2: "",
      resAddrLine3: "",
      telephone: hasPhone
        ? `(585)555-01${String(rng.int(0, 99)).padStart(2, "0")}`
        : "",
      email: hasEmail
        ? `${firstName}.${surname}${rng.int(1, 99)}@example.test`.toLowerCase()
        : "",
      mailingAddress1: hasMailing ? `PO BOX ${rng.int(100, 9999)}` : "",
      mailingAddress2: "",
      mailingAddress3: "",
      mailingAddress4: "",
      mailingCity: hasMailing ? h.postal.city : "",
      mailingState: hasMailing ? "NY" : "",
      mailingZip: hasMailing ? h.postal.zip : "",
      mailingZipSuffix: "",
      party: rng.weighted<Party>({
        ...place.ld.partyShares,
        ...MINOR_PARTY_WEIGHTS,
      }),
      gender,
      DOB: boeDate(dob.y, dob.m, dob.d),
      ...placeColumns(place),
      lastUpdate: boeDate(updated.y, updated.m, updated.d),
      originalRegDate: boeDate(reg.y, reg.m, reg.d),
      statevid: this.statevid(),
    };
  }
}

function streetsFor(rng: Rng, count: number): string[] {
  return rng
    .shuffle(STREET_STEMS)
    .slice(0, count)
    .map((stem) => `${stem} ${rng.pick(STREET_SUFFIXES)}`);
}

/** Bigger EDs have more streets. */
function streetCount(voters: number): number {
  return Math.min(20, Math.max(3, Math.round(voters / 12)));
}

function allPlaces(): Place[] {
  return SMALL_GEOGRAPHY.flatMap((ld) => ld.eds.map((ed) => ({ ld, ed })));
}

function placeKey(place: Place): string {
  return ltedKey({
    cityTown: place.ld.cityTown,
    legDistrict: place.ld.ld,
    electionDistrict: place.ed.ed,
  });
}

/**
 * Forces the rare values onto a few voters, so every party, gender, suffix and edge case shows up
 * however the dice fall. Picks voters spread through the list.
 */
function forceEdgeCases(rng: Rng, voters: VoterRow[]): void {
  const pool = rng.shuffle(voters.map((_, i) => i));
  let cursor = 0;
  const take = () => voters[pool[cursor++]!]!;

  for (const party of ALL_PARTIES) take().party = party;
  for (const gender of ALL_GENDERS) take().gender = gender;
  for (const suffix of SUFFIXES) {
    const v = take();
    v.gender = "M";
    v.firstName = rng.pick(MALE_FIRST_NAMES);
    v.suffixName = suffix;
  }
  // The BOE's placeholder birth date for unknown DOBs.
  for (let i = 0; i < 4; i++) take().DOB = "01/01/1850";
  // Blank residential address.
  for (let i = 0; i < 3; i++) {
    const v = take();
    v.houseNum = "";
    v.street = "";
    v.apartment = "";
    v.zipSuffix = "";
  }
  // An email the app should treat as invalid.
  for (let i = 0; i < 2; i++) {
    const v = take();
    v.email = `${v.firstName}.${v.lastName}.example.test`.toLowerCase();
  }
  // No phone and no email.
  for (let i = 0; i < 5; i++) {
    const v = take();
    v.telephone = "";
    v.email = "";
  }
}

function generateVoters(rng: Rng): {
  voters: VoterRow[];
  byPlace: Map<string, VoterRow[]>;
} {
  const factory = new VoterFactory(rng.fork("ids"));
  const people = rng.fork("people");
  const voters: VoterRow[] = [];
  const byPlace = new Map<string, VoterRow[]>();

  for (const place of allPlaces()) {
    const here: VoterRow[] = [];
    const streets = streetsFor(people, streetCount(place.ed.voters));
    const buildingVoters = place.ed.apartmentBuildingVoters ?? 0;
    const building = makeHousehold(people, place.ed, streets);
    let unit = 0;
    while (here.length < place.ed.voters) {
      const household = makeHousehold(people, place.ed, streets);
      // The building's voters come first, one household to an apartment.
      const inBuilding = here.length < buildingVoters;
      if (inBuilding) {
        household.houseNum = building.houseNum;
        household.street = building.street;
        household.postal = building.postal;
        household.zipSuffix = building.zipSuffix;
        household.apartment = `APT ${++unit}`;
      }
      const size = Math.min(
        Number(people.weighted({ "1": 45, "2": 40, "3": 12, "4": 3 })),
        (inBuilding ? buildingVoters : place.ed.voters) - here.length,
      );
      for (let i = 0; i < size; i++) {
        // Most households share a surname; some don't.
        const surname =
          i > 0 && people.chance(0.15)
            ? people.pick(SURNAMES)
            : household.surname;
        here.push(factory.voter(place, household, surname));
      }
    }
    byPlace.set(placeKey(place), here);
    voters.push(...here);
  }

  forceEdgeCases(rng.fork("edge-cases"), voters);
  return { voters, byPlace };
}

/* ------------------------------------------------------------------ *
 * Crosswalk, committees and members
 * ------------------------------------------------------------------ */

function generateCrosswalk(): CrosswalkSpec[] {
  return allPlaces()
    .filter(({ ed }) => ed.crosswalk !== "none")
    .map(({ ld, ed }) => ({
      cityTown: ld.cityTown,
      legDistrict: ld.ld,
      electionDistrict: ed.ed,
      stateAssemblyDistrict:
        ed.crosswalk === "emptyAd" ? "" : ed.assemblyDistrict,
      stateSenateDistrict: ed.senateDistrict,
      congressionalDistrict: ed.congressionalDistrict,
      countyLegDistrict: ed.countyLegDistrict,
    }));
}

function randomWeight(rng: Rng): string | null {
  if (rng.chance(0.15)) return null;
  return (rng.int(8 * 4, 120 * 4) / 4).toFixed(2);
}

function hasCommittee(ed: ElectionDistrict, term: TermKey): boolean {
  return term === "active" ? ed.committee : (ed.pastCommittee ?? ed.committee);
}

function eligibleCandidates(voters: VoterRow[] | undefined): VoterRow[] {
  return (voters ?? []).filter(
    (v) => v.party === REQUIRED_PARTY && v.street !== "",
  );
}

/** How many members a committee has. Last term was nearly full; this term many are still empty. */
const FILL_WEIGHTS = {
  past: { "4": 55, "3": 20, "2": 14, "1": 11, "0": 0 },
  active: { "4": 40, "3": 12, "2": 8, "1": 6, "0": 34 },
} as const;

/** How many seats each active-term committee fills; a few are pinned so the scenarios always exist. */
const PINNED_FILL: Record<string, number> = {
  "ROCHESTER/17/1": 4, // full (CAPACITY)
  "ROCHESTER/17/2": 3, // three from ED 2, plus one from ED 3 below: full
  "ROCHESTER/17/4": 0, // empty
  "ROCHESTER/17/6": 2, // two, plus one from ED 1 below (different AD)
  "ROCHESTER/25/6": 2, // members on a committee with an empty AD
  "GREECE/50/7": 1, // a member on a committee with no crosswalk row
  "PENFIELD/57/1": 4,
  "PENFIELD/57/3": 0,
  "PENFIELD/57/9": 0, // no voters to draw from
};

/** Members who live in another ED than the committee they serve on. */
const CROSS_ED_MEMBERS: {
  committee: string;
  from: string;
  scenario: string;
}[] = [
  {
    committee: "ROCHESTER/17/2",
    from: "ROCHESTER/17/3",
    scenario: "Home ED differs from the committee's ED, same AD (allowed)",
  },
  {
    committee: "ROCHESTER/17/6",
    from: "ROCHESTER/17/1",
    scenario:
      "Home ED in another AD (fails the residency rule; flagged by the BOE scan)",
  },
];

function generateCommitteesAndMembers(
  rng: Rng,
  byPlace: Map<string, VoterRow[]>,
) {
  const committees: CommitteeSpec[] = [];
  const memberships: MembershipSpec[] = [];
  const weights = rng.fork("weights");
  const fill = rng.fork("fill");

  for (const term of ["past", "active"] as const) {
    const usedThisTerm = new Set<string>();
    const activatedAt =
      term === "past" ? "2024-07-15T16:00:00.000Z" : "2026-07-15T16:00:00.000Z";
    const pastMembersByCommittee = new Map<string, string[]>();
    if (term === "active") {
      for (const m of memberships) {
        const key = ltedKey(m);
        pastMembersByCommittee.set(key, [
          ...(pastMembersByCommittee.get(key) ?? []),
          m.vrcnum,
        ]);
      }
    }

    for (const { ld, ed } of allPlaces()) {
      if (!hasCommittee(ed, term)) continue;
      const lted: LtedRef = {
        cityTown: ld.cityTown,
        legDistrict: ld.ld,
        electionDistrict: ed.ed,
      };
      const key = ltedKey(lted);
      const committee: CommitteeSpec = {
        ...lted,
        term,
        ltedWeight: randomWeight(weights),
        petitionedSeats: [],
      };
      committees.push(committee);

      const pinned = term === "active" ? PINNED_FILL[key] : undefined;
      const target = pinned ?? Number(fill.weighted(FILL_WEIGHTS[term]));
      const candidates = eligibleCandidates(byPlace.get(key)).filter(
        (v) => !usedThisTerm.has(v.VRCNUM),
      );
      // Most of last term's members carry over.
      const returning = new Set(
        (pastMembersByCommittee.get(key) ?? []).filter(() => fill.chance(0.7)),
      );
      const ordered = [
        ...candidates.filter((v) => returning.has(v.VRCNUM)),
        ...fill.shuffle(candidates.filter((v) => !returning.has(v.VRCNUM))),
      ];

      const seated: MembershipSpec[] = [];
      for (const voter of ordered.slice(0, target)) {
        seated.push({
          ...lted,
          term,
          vrcnum: voter.VRCNUM,
          seatNumber: seated.length + 1,
          // The real past term is all APPOINTED; this term is mostly won by petition.
          membershipType:
            term === "past" || fill.chance(0.15) ? "APPOINTED" : "PETITIONED",
          activatedAt,
        });
      }

      if (term === "active") {
        for (const cross of CROSS_ED_MEMBERS.filter(
          (c) => c.committee === key,
        )) {
          const voter = eligibleCandidates(byPlace.get(cross.from)).find(
            (v) =>
              !usedThisTerm.has(v.VRCNUM) &&
              !seated.some((s) => s.vrcnum === v.VRCNUM),
          );
          if (!voter)
            throw new Error(`No candidate in ${cross.from} for ${key}`);
          seated.push({
            ...lted,
            term,
            vrcnum: voter.VRCNUM,
            seatNumber: seated.length + 1,
            membershipType: "APPOINTED",
            activatedAt,
            scenario: cross.scenario,
          });
        }
      }

      for (const m of seated) {
        usedThisTerm.add(m.vrcnum);
        if (m.membershipType === "PETITIONED")
          committee.petitionedSeats.push(m.seatNumber);
      }
      memberships.push(...seated);
    }
  }

  return { committees, memberships };
}

/* ------------------------------------------------------------------ *
 * The second BOE version
 * ------------------------------------------------------------------ */

function findPlace(key: string): Place {
  const place = allPlaces().find((p) => placeKey(p) === key);
  if (!place) throw new Error(`Unknown place ${key}`);
  return place;
}

/**
 * The next BOE file: most voters unchanged, some dropped, re-registered in another party or moved,
 * plus new registrants. A few active-term members get each change, so the BOE flagging run has
 * something to flag.
 */
function generateSecondEntry(
  rng: Rng,
  firstEntry: VoterRow[],
  memberships: MembershipSpec[],
  byPlace: Map<string, VoterRow[]>,
): { secondEntry: VoterRow[]; flaggedMembers: Dataset["flaggedMembers"] } {
  const changeDate = () => boeDate(2026, rng.int(6, 10), rng.int(1, 28));
  const activeMembers = memberships.filter(
    (m) => m.term === "active" && !m.scenario,
  );
  const memberVrcs = new Set(
    memberships.filter((m) => m.term === "active").map((m) => m.vrcnum),
  );

  // Changes land on members the two Leader personas can see (ROCHESTER LD 17, PENFIELD), whose
  // committees all have an AD, so each flag has exactly one cause.
  const taken = new Set<string>();
  const pickMember = (cityTown: string, legDistrict: number): string => {
    const choice = rng.pick(
      activeMembers.filter(
        (m) =>
          m.cityTown === cityTown &&
          m.legDistrict === legDistrict &&
          !taken.has(m.vrcnum),
      ),
    ).vrcnum;
    taken.add(choice);
    return choice;
  };
  const dropped = new Set([
    pickMember("PENFIELD", 57),
    pickMember("ROCHESTER", 17),
  ]);
  const partyChanged = new Set([
    pickMember("PENFIELD", 57),
    pickMember("ROCHESTER", 17),
  ]);
  // ROCHESTER LD 17 is AD 136/138; the mover lands in AD 137.
  const movedOut = new Set([pickMember("ROCHESTER", 17)]);

  const flaggedMembers: Dataset["flaggedMembers"] = [
    ...[...dropped].map((vrcnum) => ({ vrcnum, change: "dropped" as const })),
    ...[...partyChanged].map((vrcnum) => ({
      vrcnum,
      change: "partyChange" as const,
    })),
    ...[...movedOut].map((vrcnum) => ({
      vrcnum,
      change: "movedOutOfAd" as const,
    })),
  ];

  // The mover lands in an ED with a different AD (ROCHESTER LD 25 ED 2, AD 137).
  const destination = findPlace("ROCHESTER/25/2");
  const destStreets = streetsFor(rng, 3);

  const secondEntry: VoterRow[] = [];
  for (const voter of firstEntry) {
    if (dropped.has(voter.VRCNUM)) continue;
    const isMember = memberVrcs.has(voter.VRCNUM);
    // Random churn among non-members: ~1% leave the file, ~0.5% change party, ~0.5% move within the ED.
    if (!isMember && rng.chance(0.01)) continue;
    const next = { ...voter };
    if (partyChanged.has(voter.VRCNUM)) {
      next.party = rng.pick(["BLK", "REP"]);
      next.lastUpdate = changeDate();
    } else if (movedOut.has(voter.VRCNUM)) {
      Object.assign(
        next,
        placeColumns(destination),
        addressColumns(makeHousehold(rng, destination.ed, destStreets)),
      );
      next.lastUpdate = changeDate();
    } else if (!isMember && rng.chance(0.005)) {
      next.party = rng.pick(ALL_PARTIES.filter((p) => p !== voter.party));
      next.lastUpdate = changeDate();
    } else if (!isMember && voter.street !== "" && rng.chance(0.005)) {
      next.houseNum = String(rng.int(1, 2400));
      next.lastUpdate = changeDate();
    }
    secondEntry.push(next);
  }

  // New registrants, ~1% of the file, spread over the EDs that have voters.
  const factory = new VoterFactory(rng.fork("new-registrant-ids"));
  const places = allPlaces().filter((p) => p.ed.voters > 0);
  const newCount = Math.round(firstEntry.length * 0.01);
  for (let i = 0; i < newCount; i++) {
    const place = rng.pick(places);
    const sample = rng.pick(byPlace.get(placeKey(place))!);
    const household = makeHousehold(rng, place.ed, [
      sample.street || "MOSSBANK LN",
    ]);
    const voter = factory.voter(place, household);
    // Above every first-file VRCNUM, so the two ranges never collide.
    voter.VRCNUM = `99${String(9_000_000 + i).padStart(7, "0")}`;
    voter.statevid = `NY9998${String(i + 1).padStart(14, "0")}`;
    voter.originalRegDate = changeDate();
    voter.lastUpdate = voter.originalRegDate;
    secondEntry.push(voter);
  }

  return { secondEntry, flaggedMembers };
}

/* ------------------------------------------------------------------ */

export function generateDataset(seed: number): Dataset {
  const rng = createRng(seed);
  const { voters: firstEntry, byPlace } = generateVoters(rng.fork("voters"));
  const { committees, memberships } = generateCommitteesAndMembers(
    rng.fork("committees"),
    byPlace,
  );
  const { secondEntry, flaggedMembers } = generateSecondEntry(
    rng.fork("second-entry"),
    firstEntry,
    memberships,
    byPlace,
  );
  return {
    seed,
    version: GENERATOR_VERSION,
    firstEntry,
    secondEntry,
    crosswalk: generateCrosswalk(),
    committees,
    memberships,
    flaggedMembers,
  };
}

/** The BOE file has no header row; every field is quoted. */
export function toBoeCsv(rows: VoterRow[]): string {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  return (
    rows
      .map((row) => VOTER_COLUMNS.map((c) => quote(row[c])).join(","))
      .join("\n") + "\n"
  );
}
