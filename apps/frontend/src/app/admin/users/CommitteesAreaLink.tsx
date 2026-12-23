import React from "react";
import Link from "next/link";
import { jurisdictionLabel } from "~/lib/invites/display";
import { committeesHref } from "./areaLink";
import type { SavedGrant } from "./AreaLinkPanel";

/** An area's name, opening it in Committees. Only for active-term areas: Committees shows no other term. */
export function CommitteesAreaLink({
  cityTown,
  legDistrict,
}: {
  cityTown: string;
  legDistrict: number | null;
}) {
  return (
    <Link
      href={committeesHref({ cityTown, legDistrict })}
      // The invite list can show dozens of these, and each would prefetch its own copy of the page.
      prefetch={false}
      // `relative` holds the hidden text here. Without it, the users table's `overflow-hidden` doesn't
      // clip that text, and it makes the whole page scroll sideways on a phone.
      className="relative font-medium underline underline-offset-4"
    >
      {jurisdictionLabel(cityTown, legDistrict)}
      <span className="sr-only"> in Committees</span>
    </Link>
  );
}

/** Goes beside the form that saved. It leaves focus alone, so the Admin can go on adding areas. */
export function SavedNote({ saved }: { saved: SavedGrant | null }) {
  return (
    // Always present, because screen readers announce changes inside a status, not a new one.
    <div role="status" className="text-sm">
      {saved && (
        <p className="mt-2">
          {saved.kind === "assigned" ? "Assigned to" : "Invited"}{" "}
          {saved.recipient}. Open in Committees:{" "}
          {saved.jurisdictions.map((j, index) => (
            <React.Fragment key={`${j.cityTown}-${j.legDistrict ?? "all"}`}>
              {index > 0 && ", "}
              <CommitteesAreaLink {...j} />
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
}
