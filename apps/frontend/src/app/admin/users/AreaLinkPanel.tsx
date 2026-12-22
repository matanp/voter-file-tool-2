"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { jurisdictionLabel } from "~/lib/invites/display";
import { mapHref, type AreaLinkRequest } from "./areaLink";

/** A grant the Admin has just saved from either form. */
export type SavedGrant = {
  /** A Leader's name or email, or the invited email. */
  recipient: string;
  kind: "assigned" | "invited";
  jurisdictions: Array<{ cityTown: string; legDistrict: number | null }>;
};

interface AreaLinkPanelProps {
  request: AreaLinkRequest;
  saved: SavedGrant | null;
  hasLeaders: boolean;
  onChooseExisting: () => void;
  onChooseInvite: () => void;
}

export function AreaLinkPanel({
  request: { area, problem, showOpenInvites },
  saved,
  hasLeaders,
  onChooseExisting,
  onChooseInvite,
}: AreaLinkPanelProps) {
  if (saved) return <SavedPanel saved={saved} linkedTown={area?.cityTown} />;

  if (!area) {
    return (
      <Alert variant="warning">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>The link&apos;s area wasn&apos;t found</AlertTitle>
        <AlertDescription>{problem}</AlertDescription>
      </Alert>
    );
  }

  const areaName =
    area.legDistrict === null
      ? area.cityTown
      : jurisdictionLabel(area.cityTown, area.legDistrict);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {showOpenInvites ? "Leader invites for" : "Assign a Leader to"}{" "}
          {areaName}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {problem && (
          <Alert variant="warning">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>District needed</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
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

function SavedPanel({
  saved: { kind, recipient, jurisdictions },
  linkedTown,
}: {
  saved: SavedGrant;
  linkedTown: string | undefined;
}) {
  // The save button can be a screen below this panel, so bring the next step into view.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => panelRef.current?.focus(), []);

  const town =
    jurisdictions.find((j) => j.cityTown === linkedTown)?.cityTown ??
    jurisdictions[0]?.cityTown;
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
        {town && (
          <Button asChild>
            <Link href={mapHref(town)}>Back to the map at {town}</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
