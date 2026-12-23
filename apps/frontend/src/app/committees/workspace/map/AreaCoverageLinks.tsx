import React from "react";
import Link from "next/link";

import { usersPageHref } from "~/app/admin/users/areaLink";
import type { CoverageArea } from "~/lib/committees/leaderCoverage";
import { formatTownName } from "../gridModel";
import { AreaCoverageText } from "./AreaCoverageText";
import { coverageFor } from "./townTableModel";
import type { LeaderCoverage } from "./useLeaderCoverage";

/**
 * Who covers one area, in words, with the way to the Users page when nobody does yet: to assign a
 * Leader, or to the open invites. Coverage that is loading, failed or unknown gets no link.
 */
export function AreaCoverageLinks({
  coverage,
  area,
}: {
  coverage: LeaderCoverage;
  area: CoverageArea;
}) {
  const words = <AreaCoverageText coverage={coverage} area={area} />;
  const place = `${formatTownName(area.cityTown)} LD ${area.legDistrict}`;
  switch (coverageFor(coverage, area)?.state) {
    case "noLeader":
      return (
        <>
          {words} ·{" "}
          <UsersPageLink href={usersPageHref(area)}>
            Assign a Leader<span className="sr-only"> to {place}</span>
          </UsersPageLink>
        </>
      );
    case "leaderInvited":
      return (
        <UsersPageLink href={usersPageHref(area, { openInvites: true })}>
          {words}
          <span className="sr-only"> (open invites for {place})</span>
        </UsersPageLink>
      );
    default:
      return words;
  }
}

function UsersPageLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      // The table can show dozens of these, and each would prefetch its own copy of the page.
      prefetch={false}
      className="whitespace-nowrap rounded text-blue-700 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
    >
      {children}
    </Link>
  );
}
