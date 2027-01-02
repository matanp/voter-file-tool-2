"use client";

import React, { useState } from "react";
import {
  committeeLabelParts,
  hasLegDistrict,
} from "@voter-file-tool/shared-validators";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { CommitteePetition } from "./CommitteePetition";

interface PetitionOutcomesClientProps {
  termLabel: string;
  committeeLists: Array<{
    id: number;
    cityTown: string;
    legDistrict: number;
    electionDistrict: number;
  }>;
  maxSeats: number;
  initialCommitteeListId?: number | null;
}

export function PetitionOutcomesClient({
  termLabel,
  committeeLists,
  maxSeats,
  initialCommitteeListId = null,
}: PetitionOutcomesClientProps) {
  const [committeeListId, setCommitteeListId] = useState(initialCommitteeListId);
  const selected = committeeLists.find((c) => c.id === committeeListId);

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="grid gap-2">
        <Label>Term</Label>
        <p className="text-sm text-muted-foreground">{termLabel}</p>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="committee">Committee</Label>
        <Select
          value={selected ? String(selected.id) : ""}
          onValueChange={(v) => setCommitteeListId(v ? parseInt(v, 10) : null)}
        >
          <SelectTrigger id="committee">
            <SelectValue placeholder="Select committee" />
          </SelectTrigger>
          <SelectContent>
            {committeeLists.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>
                {c.cityTown} · ED {c.electionDistrict}
                {hasLegDistrict(c) && ` · Leg ${c.legDistrict}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {selected && (
        <CommitteePetition
          key={selected.id}
          committeeListId={selected.id}
          committeeName={committeeLabelParts(selected).join(" ")}
          maxSeats={maxSeats}
        />
      )}
    </div>
  );
}
