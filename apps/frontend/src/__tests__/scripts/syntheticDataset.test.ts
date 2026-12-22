/**
 * @jest-environment node
 */
import {
  MAX_SEATS,
  REQUIRED_PARTY,
  VOTER_COLUMNS,
  generateDataset,
  toBoeCsv,
} from "../../../scripts/synthetic/generate";
import { SMALL_GEOGRAPHY } from "../../../scripts/synthetic/geography";
import {
  markerComment,
  parseMarker,
  resolveSyntheticTarget,
} from "../../../scripts/synthetic/guard";
import personas from "../../../scripts/synthetic/personas.json";
import { TOWN_CODE_TO_CITY } from "~/lib/lted/monroeTownCodes";

const data = generateDataset(1);

describe("generateDataset", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    expect(generateDataset(1)).toEqual(data);
    expect(generateDataset(2).firstEntry).not.toEqual(data.firstEntry);
  });

  it("only uses reserved or invented identifiers and contact details", () => {
    for (const voter of [...data.firstEntry, ...data.secondEntry]) {
      expect(voter.VRCNUM).toMatch(/^99\d{7}$/);
      expect(voter.statevid).toMatch(/^NY999[89]\d{14}$/);
      expect(voter.telephone).toMatch(/^(\(585\)555-01\d\d)?$/);
      if (voter.email) expect(voter.email).toMatch(/example\.test$/);
    }
    for (const entry of [data.firstEntry, data.secondEntry]) {
      expect(new Set(entry.map((v) => v.VRCNUM)).size).toBe(entry.length);
    }
  });

  it("places voters in the geography table's towns", () => {
    for (const ld of SMALL_GEOGRAPHY) {
      expect(TOWN_CODE_TO_CITY[ld.townCode]).toBe(ld.cityTown);
    }
  });

  it("spreads voters unevenly, with each town's own party mix", () => {
    const byEd = new Map<string, number>();
    const byAddress = new Map<string, number>();
    const demShare = (townCode: string) => {
      const town = data.firstEntry.filter((v) => v.townCode === townCode);
      return (
        town.filter((v) => v.party === REQUIRED_PARTY).length / town.length
      );
    };
    const add = (map: Map<string, number>, key: string) =>
      map.set(key, (map.get(key) ?? 0) + 1);
    for (const v of data.firstEntry) {
      add(byEd, `${v.townCode}/${v.L_T}/${v.electionDistrict}`);
      if (v.street) add(byAddress, `${v.houseNum} ${v.street} ${v.zipCode}`);
    }
    const sizes = [...byEd.values()];
    expect(Math.max(...sizes)).toBeGreaterThan(1000);
    expect(sizes.filter((n) => n < 20)).toHaveLength(2);
    expect(Math.max(...byAddress.values())).toBeGreaterThanOrEqual(55);
    expect(demShare("080")).toBeGreaterThan(0.5);
    expect(demShare("060")).toBeLessThan(0.42);
  });

  it("covers every party, gender, suffix and the voter edge cases", () => {
    const values = (column: (typeof VOTER_COLUMNS)[number]) =>
      new Set(data.firstEntry.map((v) => v[column]));
    expect(values("party")).toEqual(
      new Set([
        "DEM",
        "BLK",
        "REP",
        "CON",
        "WOR",
        "OTH",
        "IND",
        "LBT",
        "WEP",
        "GRE",
      ]),
    );
    expect(values("gender")).toEqual(new Set(["F", "M", "U", "X", "I"]));
    for (const suffix of ["JR", "SR", "II", "III", "IV", "V"]) {
      expect(values("suffixName")).toContain(suffix);
    }
    expect(data.firstEntry.some((v) => v.DOB === "01/01/1850")).toBe(true);
    expect(data.firstEntry.some((v) => v.street === "")).toBe(true);
    expect(data.firstEntry.some((v) => v.email && !v.email.includes("@"))).toBe(
      true,
    );
    expect(data.firstEntry.some((v) => v.mailingAddress1 !== "")).toBe(true);
    expect(
      data.firstEntry.some((v) => v.townCode === "060" && v.city === "WEBSTER"),
    ).toBe(true);
  });

  it("seats eligible voters, at most once per term and within the seat limit", () => {
    const byVrc = new Map(data.firstEntry.map((v) => [v.VRCNUM, v]));
    for (const term of ["past", "active"] as const) {
      const members = data.memberships.filter((m) => m.term === term);
      expect(new Set(members.map((m) => m.vrcnum)).size).toBe(members.length);
      for (const m of members) {
        expect(byVrc.get(m.vrcnum)?.party).toBe(REQUIRED_PARTY);
        expect(m.seatNumber).toBeGreaterThanOrEqual(1);
        expect(m.seatNumber).toBeLessThanOrEqual(MAX_SEATS);
      }
    }
    const fills = data.committees
      .filter((c) => c.term === "active")
      .map(
        (c) =>
          data.memberships.filter(
            (m) =>
              m.term === "active" &&
              m.cityTown === c.cityTown &&
              m.legDistrict === c.legDistrict &&
              m.electionDistrict === c.electionDistrict,
          ).length,
      );
    expect(fills).toContain(MAX_SEATS);
    expect(fills).toContain(0);
    expect(fills.some((n) => n > 0 && n < MAX_SEATS)).toBe(true);
  });

  it("changes some members in the second file so the BOE scan flags them", () => {
    const second = new Map(data.secondEntry.map((v) => [v.VRCNUM, v]));
    const changes = data.flaggedMembers.map((f) => f.change).sort();
    expect(changes).toEqual([
      "dropped",
      "dropped",
      "movedOutOfAd",
      "partyChange",
      "partyChange",
    ]);
    for (const { vrcnum, change } of data.flaggedMembers) {
      if (change === "dropped") expect(second.has(vrcnum)).toBe(false);
      if (change === "partyChange")
        expect(second.get(vrcnum)?.party).not.toBe(REQUIRED_PARTY);
      if (change === "movedOutOfAd")
        expect(second.get(vrcnum)?.stateAssmblyDistrict).toBe("137");
    }
  });

  it("writes a headerless BOE file with 39 quoted fields per row", () => {
    const [first] = toBoeCsv(data.firstEntry.slice(0, 2)).trim().split("\n");
    expect(VOTER_COLUMNS).toHaveLength(39);
    expect(first!.match(/"(?:[^"]|"")*"/g)).toHaveLength(39);
    expect(first!.startsWith(`"${data.firstEntry[0]!.VRCNUM}"`)).toBe(true);
  });
});

describe("personas", () => {
  it("have unique ids and emails on the reserved test domain", () => {
    const ids = personas.users.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const user of [...personas.users, ...personas.invites]) {
      expect(user.email).toMatch(/@example\.test$/);
    }
  });
});

describe("resolveSyntheticTarget", () => {
  it("points a local server URL at the synthetic database", () => {
    const target = resolveSyntheticTarget(
      "postgresql://user:pw@localhost:5432/postgres1",
      "vft_synthetic",
    );
    expect(target.url).toBe(
      "postgresql://user:pw@localhost:5432/vft_synthetic",
    );
    expect(target.adminUrl).toBe(
      "postgresql://user:pw@localhost:5432/postgres",
    );
  });

  it.each([
    [
      "postgresql://user:pw@ep-example.neon.tech/neondb",
      "vft_synthetic",
      /not local/,
    ],
    ["postgresql://user:pw@localhost:5432/x", "postgres1", /_synthetic/],
    ["postgresql://user:pw@localhost:5432/x", "voter_file_test", /_synthetic/],
    [
      "postgresql://user:pw@localhost:5432/x",
      "Bad-Name_synthetic",
      /_synthetic/,
    ],
    [
      "postgresql://user:pw@localhost:5432/x?host=ep-example.neon.tech",
      "vft_synthetic",
      /overrides its host/,
    ],
    [
      "postgresql://user:pw@localhost:5432/x?hostaddr=10.0.0.1",
      "vft_synthetic",
      /overrides its host/,
    ],
    ["mysql://user:pw@localhost/x", "vft_synthetic", /postgres/],
    ["not a url", "vft_synthetic", /valid URL/],
  ])("refuses %s → %s", (url, database, message) => {
    expect(() => resolveSyntheticTarget(url, database)).toThrow(message);
  });
});

describe("marker", () => {
  it("round-trips and ignores other comments", () => {
    const marker = {
      synthetic: true as const,
      generator: "vft-synthetic" as const,
      version: 1,
      profile: "small" as const,
      seed: 1,
      builtAt: "2026-12-20T00:00:00.000Z",
    };
    expect(parseMarker(markerComment(marker))).toEqual(marker);
    expect(parseMarker("reset-ust-db complete")).toBeNull();
    expect(parseMarker(null)).toBeNull();
  });
});
