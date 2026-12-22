import {
  buildLeaderCoverage,
  type LeaderAssignment,
} from "~/lib/committees/leaderCoverage";

const GREECE_5 = { cityTown: "GREECE", legDistrict: 5 };
const GREECE_7 = { cityTown: "GREECE", legDistrict: 7 };
const CHILI_5 = { cityTown: "CHILI", legDistrict: 5 };
const AREAS = [CHILI_5, GREECE_5, GREECE_7];

function assignment(
  cityTown: string,
  legDistrict: number | null,
  user: Partial<LeaderAssignment["user"]> = {},
): LeaderAssignment {
  return {
    cityTown,
    legDistrict,
    user: {
      id: "leader-1",
      name: "Pat Example",
      email: "pat@example.com",
      ...user,
    },
  };
}

const states = (coverage: ReturnType<typeof buildLeaderCoverage>) =>
  coverage.map((area) => area.state);

describe("buildLeaderCoverage", () => {
  it("keeps every area when nobody covers any", () => {
    expect(buildLeaderCoverage(AREAS, [], [])).toEqual(
      AREAS.map((area) => ({
        ...area,
        state: "noLeader",
        leaders: [],
        hasOpenInvite: false,
      })),
    );
  });

  it("covers only the assigned legislative district of the assigned town", () => {
    const coverage = buildLeaderCoverage(AREAS, [assignment("GREECE", 5)], []);
    expect(states(coverage)).toEqual(["noLeader", "hasLeader", "noLeader"]);
  });

  it("covers every district of a town for a whole-town assignment", () => {
    const coverage = buildLeaderCoverage(
      AREAS,
      [assignment("GREECE", null)],
      [],
    );
    expect(states(coverage)).toEqual(["noLeader", "hasLeader", "hasLeader"]);
  });

  it("marks areas invited by district or by whole town", () => {
    expect(states(buildLeaderCoverage(AREAS, [], [GREECE_7]))).toEqual([
      "noLeader",
      "noLeader",
      "leaderInvited",
    ]);
    expect(
      states(
        buildLeaderCoverage(
          AREAS,
          [],
          [{ cityTown: "GREECE", legDistrict: null }],
        ),
      ),
    ).toEqual(["noLeader", "leaderInvited", "leaderInvited"]);
  });

  it("puts a Leader ahead of an open invite and still reports the invite", () => {
    const [area] = buildLeaderCoverage(
      [GREECE_5],
      [assignment("GREECE", 5)],
      [GREECE_5],
    );
    expect(area).toMatchObject({ state: "hasLeader", hasOpenInvite: true });
  });

  it("lists a Leader once when they hold both the town and the district", () => {
    const [area] = buildLeaderCoverage(
      [GREECE_5],
      [assignment("GREECE", null), assignment("GREECE", 5)],
      [],
    );
    expect(area?.leaders).toEqual(["Pat Example"]);
  });

  it("lists two Leaders who share a name, and uses email when the name is missing or blank", () => {
    const [area] = buildLeaderCoverage(
      [GREECE_5],
      [
        assignment("GREECE", 5, { id: "a" }),
        assignment("GREECE", null, { id: "b" }),
        assignment("GREECE", 5, {
          id: "c",
          name: null,
          email: "c@example.com",
        }),
        assignment("GREECE", 5, { id: "d", name: " ", email: "d@example.com" }),
      ],
      [],
    );
    expect(area?.leaders).toEqual([
      "c@example.com",
      "d@example.com",
      "Pat Example",
      "Pat Example",
    ]);
  });
});
