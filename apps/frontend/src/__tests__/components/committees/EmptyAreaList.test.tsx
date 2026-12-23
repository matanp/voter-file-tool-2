import React from "react";
import { render, screen } from "@testing-library/react";

import { EmptyAreaList } from "~/app/committees/workspace/map/EmptyAreaList";
import type { EmptyAreas } from "~/app/committees/workspace/map/emptyAreasModel";
import { areaKey } from "~/lib/boundaries/boundaryFile";
import type { EdRollup } from "~/lib/validations/committee";

const committee = (electionDistrict: number): EdRollup => ({
  committeeListId: electionDistrict,
  cityTown: "ROCHESTER",
  legDistrict: 28,
  electionDistrict,
  filled: 0,
  totalSeats: 4,
  unassignedCount: 0,
  pendingCount: 0,
  designationWeight: null,
  missingWeightSeatNumbers: [],
});

const NONE = { connected: [], alone: [], unplaced: [] };

function renderList(areas: Partial<EmptyAreas>, open: boolean) {
  render(
    <EmptyAreaList
      areas={{ status: "ready", ...NONE, ...areas }}
      onRetry={() => undefined}
      coverage={{
        status: "ready",
        areas: new Map([
          [
            areaKey("ROCHESTER", 28),
            {
              cityTown: "ROCHESTER",
              legDistrict: 28,
              state: "noLeader",
              leaders: [],
              hasOpenInvite: false,
            },
          ],
        ]),
      }}
      chosen={null}
      onChoose={() => undefined}
      expanded={{ isExpanded: () => open, setExpanded: () => undefined }}
      onSelectCommittee={() => undefined}
    />,
  );
}

const assignLink = () =>
  screen.getByRole("link", { name: "Assign a Leader to Rochester LD 28" });

describe("EmptyAreaList", () => {
  it.each([["collapsed", false], ["expanded", true]])(
    "links a connected area within one district once when %s",
    (_case, open) => {
      renderList(
        {
          connected: [
            {
              committees: [committee(5), committee(7)],
              towns: [{ cityTown: "ROCHESTER", count: 2 }],
            },
          ],
        },
        open,
      );
      expect(screen.queryAllByRole("button", { name: /^ED / })).toHaveLength(open ? 2 : 0);
      expect(assignLink()).toHaveAttribute("href", "/admin/users?town=ROCHESTER&ld=28");
    },
  );

  it.each([
    ["with no empty neighbor", { alone: [committee(5)] }],
    ["not on the map", { unplaced: [committee(5)] }],
  ])("links the only district of the committees %s once expanded", (title, areas) => {
    renderList(areas, true);
    expect(screen.getByRole("button", { name: new RegExp(title) })).toBeInTheDocument();
    expect(assignLink()).toHaveAttribute("href", "/admin/users?town=ROCHESTER&ld=28");
  });
});
