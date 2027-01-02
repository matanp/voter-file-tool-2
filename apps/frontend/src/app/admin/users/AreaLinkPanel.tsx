"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { jurisdictionLabel } from "~/lib/invites/display";
import {
  areaName,
  committeesHref,
  coversArea,
  type AreaLink,
  type AreaLinkRequest,
} from "./areaLink";
import type { UserWithJurisdictions } from "./page";

/** A grant the Admin has just saved from either form. */
export type SavedGrant = {
  /** The assignment's or invite's id. */
  id: string;
  /** A Leader's name or email, or the invited email. */
  recipient: string;
  kind: "assigned" | "invited";
  jurisdictions: Array<{ cityTown: string; legDistrict: number | null }>;
};

interface AreaLinkPanelProps {
  request: AreaLinkRequest;
  leaders: UserWithJurisdictions[];
  onChooseExisting: () => void;
  onChooseInvite: () => void;
}

export function AreaLinkPanel({
  request: { area, problem, showOpenInvites },
  leaders,
  onChooseExisting,
  onChooseInvite,
}: AreaLinkPanelProps) {
  if (!area) {
    return (
      <Alert variant="warning">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>The link&apos;s area wasn&apos;t found</AlertTitle>
        <AlertDescription>{problem}</AlertDescription>
      </Alert>
    );
  }

  const hasLeaders = leaders.length > 0;
  const covering = leaders
    .map((leader) => ({
      ...leader,
      jurisdictions: leader.jurisdictions.filter((j) => coversArea([j], area)),
    }))
    .filter((leader) => leader.jurisdictions.length > 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {showOpenInvites ? "Leader invites for" : "Assign a Leader to"}{" "}
          {areaName(area)}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {problem && (
          <Alert variant="warning">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>District not filled in</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
        {covering.length > 0 && (
          <div className="space-y-1 text-sm">
            <p className="font-medium">Leaders already in {areaName(area)}:</p>
            <ul className="list-disc pl-5">
              {covering.map(({ id, name, email, jurisdictions }) => (
                <li key={id}>
                  {name ?? email}:{" "}
                  {jurisdictions
                    .map((j) => jurisdictionLabel(j.cityTown, j.legDistrict))
                    .join(", ")}
                </li>
              ))}
            </ul>
            <p>You can still add another.</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!hasLeaders}
            onClick={onChooseExisting}
          >
            Give it to an existing Leader
          </Button>
          <Button variant="outline" onClick={onChooseInvite}>
            Invite a new Leader
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {hasLeaders
            ? "For an existing Leader, choose Manage in their row, then Add. "
            : "There are no Leader accounts yet. "}
          For a new Leader, enter their email. Nothing changes until you save.
        </p>
      </CardContent>
    </Card>
  );
}

export function SavedPanel({
  saved,
  linkedArea,
}: {
  saved: SavedGrant;
  linkedArea: AreaLink | null;
}) {
  const { kind, recipient, jurisdictions } = saved;
  // The save button can be a screen below this panel, so bring the next step into view.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => panelRef.current?.focus(), [saved]);

  // A Leader given the whole town still sends the Admin back to the district they came from.
  const mapArea =
    linkedArea &&
    linkedArea.legDistrict !== null &&
    coversArea(jurisdictions, linkedArea)
      ? linkedArea
      : (jurisdictions.find((j) => j.cityTown === linkedArea?.cityTown) ??
        jurisdictions[0]);
  const title = kind === "assigned" ? "Leader assigned" : "Leader invited";

  return (
    <Card ref={panelRef} tabIndex={-1} role="region" aria-label={title}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">
          {recipient}:{" "}
          {jurisdictions
            .map((j) => jurisdictionLabel(j.cityTown, j.legDistrict))
            .join(", ")}
        </p>
        {mapArea && (
          <Button asChild>
            <Link href={committeesHref(mapArea, { map: true })}>
              Back to the map at {areaName(mapArea)}
            </Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
