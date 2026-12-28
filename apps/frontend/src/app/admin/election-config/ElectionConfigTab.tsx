"use client";

import React from "react";
import { ElectionDates } from "./ElectionDates";
import { ElectionOffices } from "./ElectionOffices";
import type { OfficeName } from "@prisma/client";
import type { ElectionDay } from "~/lib/electionDateUtils";

interface ElectionConfigTabProps {
  electionDates: ElectionDay[];
  officeNames: OfficeName[];
}

export const ElectionConfigTab = ({
  electionDates,
  officeNames,
}: ElectionConfigTabProps) => {
  return (
    <div className="space-y-8">
      <ElectionDates electionDates={electionDates} />
      <ElectionOffices officeNames={officeNames} />
    </div>
  );
};
