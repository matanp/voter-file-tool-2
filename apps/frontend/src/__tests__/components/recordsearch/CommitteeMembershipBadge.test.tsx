/**
 * Record search committee badge (ticket 08): "Committee: TOWN · LD n · ED n" in a
 * member's details. VoterDetail.test.tsx covers when it shows and where it links.
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { CommitteeMembershipBadge } from "~/app/recordsearch/CommitteeMembershipBadge";
import { committeeLabel } from "~/lib/committees/committeeRef";
import {
  recordSearchCommitteeSpokenLabel,
  type RecordSearchResult,
} from "~/lib/recordSearch";
import { createMockVoterRecord } from "../../utils/testUtils";

const MEMBER: RecordSearchResult = {
  ...createMockVoterRecord({
    VRCNUM: "A1",
    firstName: "ALEX",
    lastName: "SAMPLE",
  }),
  activeCommittee: {
    committeeListId: 7,
    cityTown: "GREECE",
    legDistrict: 1,
    electionDistrict: 5,
  },
};
/** What a screen reader hears; the abbreviated parts are aria-hidden. */
const SPOKEN =
  "Committee member: GREECE, Legislative District 1, Election District 5";

describe("committee labels", () => {
  it("names the town, LD and ED, leaving out LD for a town without one", () => {
    expect(committeeLabel(MEMBER.activeCommittee!)).toBe(
      "GREECE · LD 1 · ED 5",
    );
    expect(
      committeeLabel({
        committeeListId: 8,
        cityTown: "BRIGHTON",
        legDistrict: 0,
        electionDistrict: 12,
      }),
    ).toBe("BRIGHTON · ED 12");
  });

  it("spells the label out for screen readers, with the same LD rule", () => {
    expect(recordSearchCommitteeSpokenLabel(MEMBER.activeCommittee!)).toBe(
      SPOKEN,
    );
    expect(
      recordSearchCommitteeSpokenLabel({
        committeeListId: 8,
        cityTown: "BRIGHTON",
        legDistrict: 0,
        electionDistrict: 12,
      }),
    ).toBe("Committee member: BRIGHTON, Election District 12");
  });
});

describe("CommitteeMembershipBadge", () => {
  it("shows the abbreviated label to sighted users only and the spelled-out one to screen readers", () => {
    const { container } = render(
      <CommitteeMembershipBadge committee={MEMBER.activeCommittee!} />,
    );
    const visual = Array.from(
      container.querySelectorAll('[aria-hidden="true"]'),
    ).map((el) => el.textContent);
    expect(visual).toEqual(["Committee:", "GREECE ·", "LD 1 ·", "ED 5"]);
    expect(screen.getByText(SPOKEN)).toHaveClass("sr-only");
  });
});
