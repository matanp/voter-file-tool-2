import React from "react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import { formatTownName } from "~/app/committees/workspace/gridModel";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import type { UnmatchedRow } from "./discrepancyModel";

/**
 * Three columns, so it fits a phone without scrolling sideways: who (with Voter ID),
 * where they were uploaded to, and the uploaded address.
 */
const DiscrepancyRecordsTable: React.FC<{ rows: readonly UnmatchedRow[] }> = ({
  rows,
}) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead className="max-md:px-2">Voter</TableHead>
        <TableHead className="max-md:px-2">Committee</TableHead>
        <TableHead className="max-md:px-2">Address</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map(({ VRCNUM, committee, fullRow }) => (
        <TableRow key={VRCNUM} className="align-top">
          <TableCell className="max-md:px-2">
            <span className="font-medium">{fullRow.name}</span>
            <span className="block text-xs text-slate-500">ID {VRCNUM}</span>
          </TableCell>
          <TableCell className="max-md:px-2">
            {formatTownName(committee.cityTown)}
            <span className="block text-xs text-slate-500">
              {hasLegDistrict(committee) && <>LD {committee.legDistrict} · </>}
              ED {committee.electionDistrict}
            </span>
          </TableCell>
          <TableCell className="max-md:px-2">
            {fullRow.Add1}
            <span className="block text-xs text-slate-500">{fullRow.Zip}</span>
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

export default DiscrepancyRecordsTable;
