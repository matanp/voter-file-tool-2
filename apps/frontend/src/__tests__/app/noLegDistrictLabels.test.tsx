/**
 * Labels for a committee whose town has no legislative districts, stored as
 * district -1, beside an ordinary one.
 */
import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LtedCrosswalkTab } from "~/app/admin/lted-crosswalk/LtedCrosswalkTab";
import { CommitteeGrid } from "~/app/committees/workspace/CommitteeGrid";
import { groupRollupsByTown } from "~/app/committees/workspace/gridModel";
import { EmptyAreaList } from "~/app/committees/workspace/map/EmptyAreaList";
import { MapSummary } from "~/app/committees/workspace/map/MapSummary";
import { OpenCommitteeBar } from "~/app/committees/workspace/map/OpenCommitteeBar";
import type { LeaderCoverage } from "~/app/committees/workspace/map/useLeaderCoverage";
import { CommitteeContextHeader } from "~/app/committees/workspace/CommitteeContextHeader";
import { formatLeaderAssignmentLabel } from "~/components/reports/leaderAssignmentLabel";
import { areaKey } from "~/lib/boundaries/boundaryFile";
import { jurisdictionLabel } from "~/lib/invites/display";
import type { EdRollup } from "~/lib/validations/committee";
import { fetchJsonResponse, installFetchMock } from "../utils/mocks";

jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: jest.fn() }),
}));

describe("the committee heading", () => {
  const header = (legDistrict: number) =>
    render(
      <CommitteeContextHeader
        committee={{ cityTown: "WHEATLAND", legDistrict, electionDistrict: 3 }}
        onBack={jest.fn()}
      />,
    ).container;

  it("shows a district only when there is one", () => {
    expect(header(-1)).not.toHaveTextContent(/LD/);
    expect(header(17)).toHaveTextContent("LD 17");
  });
});

it("names Leader assignments without a district by their town", () => {
  expect(jurisdictionLabel("WHEATLAND", -1)).toBe("WHEATLAND");
  expect(jurisdictionLabel("WHEATLAND", null)).toBe("WHEATLAND (all districts)");
  expect(jurisdictionLabel("ROCHESTER", 17)).toBe("ROCHESTER — LD 17");
  const label = (cityTown: string, legDistrict: number | null) =>
    formatLeaderAssignmentLabel({ cityTown, legDistrict });
  expect(label("WHEATLAND", -1)).toBe(label("WHEATLAND", null));
  expect(label("ROCHESTER", 17)).toMatch(/ – LD 17$/);
});

describe("the crosswalk table", () => {
  const row = (id: string, cityTown: string, legDistrict: number) => ({
    id,
    cityTown,
    legDistrict,
    electionDistrict: 3,
    stateAssemblyDistrict: "133",
    stateSenateDistrict: null,
    congressionalDistrict: null,
    countyLegDistrict: null,
  });

  beforeEach(() => {
    const data = [row("a", "ROCHESTER", 17), row("b", "WHEATLAND", -1)];
    installFetchMock(async () =>
      fetchJsonResponse({
        data,
        total: 2,
        page: 1,
        pageSize: 25,
        lastImported: null,
        requireAssemblyDistrictMatch: false,
        cityTowns: ["ROCHESTER", "WHEATLAND"],
      }),
    );
  });

  it("shows a dash for no district, and 0 in the form that edits it", async () => {
    render(<LtedCrosswalkTab />);
    const none = await screen.findByRole("row", { name: /WHEATLAND/ });
    expect(within(none).getAllByRole("cell")[1]).toHaveTextContent("—");
    const ordinary = screen.getByRole("row", { name: /ROCHESTER/ });
    expect(within(ordinary).getAllByRole("cell")[1]).toHaveTextContent("17");

    await userEvent.click(within(none).getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Leg District")).toHaveValue(0);
  });

  it("leaves no district out of the delete question", async () => {
    render(<LtedCrosswalkTab />);
    const none = await screen.findByRole("row", { name: /WHEATLAND/ });
    await userEvent.click(within(none).getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "mapping for WHEATLAND / ED 3.",
    );
  });
});

describe("the committees list and map text", () => {
  const rollup = (
    committeeListId: number,
    cityTown: string,
    legDistrict: number,
  ): EdRollup => ({
    committeeListId,
    cityTown,
    legDistrict,
    electionDistrict: committeeListId,
    filled: 0,
    totalSeats: 4,
    unassignedCount: 0,
    pendingCount: 0,
    designationWeight: null,
    missingWeightSeatNumbers: [],
  });
  const ONE_LD = rollup(1, "GREECE", 50);
  const NONE = rollup(2, "WHEATLAND", -1);
  const MIXED = [rollup(3, "MIXED", -1), rollup(4, "MIXED", 7)];
  const ALL = [ONE_LD, NONE, ...MIXED];
  const coverage: LeaderCoverage = {
    status: "ready",
    areas: new Map(
      ALL.map(({ cityTown, legDistrict }) => [
        areaKey(cityTown, legDistrict),
        {
          cityTown,
          legDistrict,
          state: "hasLeader",
          leaders: ["Pat Doe"],
          hasOpenInvite: false,
        },
      ]),
    ),
  };

  it("counts by town without naming a missing LD", () => {
    render(
      <MapSummary
        committees="complete"
        rollups={ALL}
        coverage={coverage}
        onRetryCoverage={jest.fn()}
        zoom={{ town: null, ld: null }}
        view={{
          sort: { key: "empty", direction: "descending" },
          setSort: jest.fn(),
          toggled: new Map([["MIXED", true]]),
          setExpanded: jest.fn(),
        }}
        onPick={jest.fn()}
        pickOpens="zoom"
        emptyAreas={{
          areas: {
            status: "ready",
            connected: [
              {
                committees: [NONE],
                towns: [{ cityTown: "WHEATLAND", count: 1 }],
              },
              {
                committees: [ONE_LD],
                towns: [{ cityTown: "GREECE", count: 1 }],
              },
            ],
            alone: [],
            unplaced: [],
          },
          onRetry: jest.fn(),
          chosen: null,
          onChoose: jest.fn(),
          expanded: { isExpanded: () => false, setExpanded: jest.fn() },
          onSelectCommittee: jest.fn(),
        }}
      />,
    );
    const rowOf = (name: RegExp) => screen.getByRole("row", { name });
    expect(rowOf(/^Greece/)).toHaveTextContent("LD 50 · Leader: Pat Doe");
    expect(rowOf(/^Wheatland/)).toHaveTextContent(/^WheatlandLeader: Pat Doe/);
    expect(screen.getByRole("row", { name: /1 LD\b/ })).toBeInTheDocument();
    expect(rowOf(/No LD/)).toBeInTheDocument();
    expect(screen.getByText(/^Wheatland 1$/).nextSibling).toHaveTextContent(
      /^Leader: Pat Doe$/,
    );
    expect(document.body).not.toHaveTextContent(/LD -1|LD 0/);
  });

  it.each([
    ["noLeader", "Assign a Leader to Wheatland"],
    ["leaderInvited", /\(open invites for Wheatland\)/],
  ] as const)(
    "names the town alone in an expanded empty area and its %s link",
    (state, link) => {
      const area = {
        cityTown: "WHEATLAND",
        legDistrict: -1,
        state,
        leaders: [],
        hasOpenInvite: state === "leaderInvited",
      };
      render(
        <EmptyAreaList
          areas={{
            status: "ready",
            connected: [],
            alone: [NONE, ONE_LD],
            unplaced: [],
          }}
          coverage={{
            status: "ready",
            areas: new Map([[areaKey("WHEATLAND", -1), area]]),
          }}
          onRetry={jest.fn()}
          chosen={null}
          onChoose={jest.fn()}
          expanded={{ isExpanded: () => true, setExpanded: jest.fn() }}
          onSelectCommittee={jest.fn()}
        />,
      );
      expect(
        screen.getByRole("button", { name: "ED 2, Wheatland" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "ED 1, Greece LD 50" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: link })).toHaveAttribute(
        "href",
        expect.stringMatching(/^\/admin\/users\?town=WHEATLAND(&invites=open)?$/),
      );
      expect(document.body).not.toHaveTextContent(/LD -1|LD 0/);
    },
  );

  it("heads the open committee's coverage with the town alone", () => {
    const bar = (area: EdRollup) =>
      render(
        <OpenCommitteeBar
          area={area}
          coverage={coverage}
          onRetryCoverage={jest.fn()}
          onClose={jest.fn()}
        />,
      ).container;
    expect(bar(NONE)).toHaveTextContent(/^Wheatland · Leader: Pat Doe/);
    expect(bar(ONE_LD)).toHaveTextContent(/^Greece LD 50 · Leader: Pat Doe/);
  });

  it("lists a town's committees that have no LD beside those that do", () => {
    const { container } = render(
      <CommitteeGrid
        groups={groupRollupsByTown(MIXED)}
        selectedCommitteeId={null}
        onSelectCommittee={jest.fn()}
      />,
    );
    expect(container).toHaveTextContent("LD 7");
    expect(container).not.toHaveTextContent(/LD -1|LD 0/);
  });
});
