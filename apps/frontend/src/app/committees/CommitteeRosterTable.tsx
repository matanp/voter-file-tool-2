"use client";

import React from "react";
import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { StatusBadge } from "~/components/ui/status-badge";
import type { EdRollup, SeatRosterRow } from "~/lib/validations/committee";
import type { TabLink } from "./workspace/tabLink";
import {
  SHOW_MEMBERSHIP_TYPE,
  seatPetitionDisplay,
} from "./workspace/tabs/roster/seatPetitionDisplay";
import { personName } from "~/lib/personName";

/**
 * Renders a rollup's designation weight. Incomplete is not zero: any
 * missing-weight seat (or a null weight) renders an em dash rather than a
 * misleading number.
 */
export function formatRollupWeight(rollup: EdRollup): string {
  if (
    rollup.designationWeight === null ||
    rollup.missingWeightSeatNumbers.length > 0
  ) {
    return "—";
  }
  return rollup.designationWeight.toFixed(2);
}

/**
 * Orders one committee's rows: seated rows by seat number, then unassigned
 * rows (active members with no seat) in their given order.
 */
function splitCommitteeRows(rows: SeatRosterRow[]): {
  seated: SeatRosterRow[];
  unassigned: SeatRosterRow[];
} {
  return {
    seated: rows
      .filter((row) => !row.unassigned)
      .sort((a, b) => (a.seatNumber ?? 0) - (b.seatNumber ?? 0)),
    unassigned: rows.filter((row) => row.unassigned),
  };
}

/** Columns the optional membership Type column adds (0 while it is hidden). */
const MEMBERSHIP_TYPE_COLUMNS = SHOW_MEMBERSHIP_TYPE ? 1 : 0;

export interface CommitteeSeatTableProps {
  /** One committee's rows (`detail.rows`): one per seat plus unassigned rows. */
  rows: SeatRosterRow[];
  /**
   * Acting privilege is Admin or above. Contact renders only when this is true
   * AND the response carries it (the server omits `contact` below Admin).
   */
  isAdmin: boolean;
  /** Accessible name for the table. */
  label: string;
  /**
   * Renders a row's action control, or null when the viewer has none for that
   * row. The Actions column appears only if some row renders one.
   */
  renderRowActions?: (row: SeatRosterRow) => React.ReactNode;
  /**
   * Renders a vacant row's action, or null for none: in the row's empty
   * Contact cell, or beside the vacancy text when there is no Contact column.
   * Kept out of the pinned Actions column so a labelled button does not widen
   * it on narrow screens.
   */
  renderVacancyAction?: (row: SeatRosterRow) => React.ReactNode;
  /** Links a pending exit to the Pending tab. */
  tabLink?: TabLink;
}

/**
 * The row-action column stays pinned to the table's right edge, so on narrow
 * screens (the detail pane at 768px, the full-width detail at 375px) a row's
 * action menu is visible without scrolling the table sideways (plan §10).
 */
const ACTIONS_STICKY_CLASS = "sticky right-0 z-[1]";

/**
 * Single-committee seat table (the workspace Roster tab, plan §7.1): seat,
 * member or vacancy, membership type (while SHOW_MEMBERSHIP_TYPE is on), contact
 * when authorized, and an optional per-row action column. There is no ED
 * column because the committee is the scope.
 */
export function CommitteeSeatTable({
  rows,
  isAdmin,
  label,
  renderRowActions,
  renderVacancyAction,
  tabLink,
}: CommitteeSeatTableProps) {
  const showContact = isAdmin && rows.some((row) => row.contact !== undefined);
  const { seated, unassigned } = splitCommitteeRows(rows);
  const actions = new Map<SeatRosterRow, React.ReactNode>();
  for (const row of rows) {
    const node = renderRowActions?.(row) ?? null;
    if (node !== null) actions.set(row, node);
  }
  const showActions = actions.size > 0;
  const columnCount =
    2 + MEMBERSHIP_TYPE_COLUMNS + (showContact ? 1 : 0) + (showActions ? 1 : 0);

  const renderRow = (row: SeatRosterRow, key: string) => (
    <SeatRow
      key={key}
      row={row}
      showContact={showContact}
      actions={showActions ? (actions.get(row) ?? null) : undefined}
      vacancyAction={renderVacancyAction?.(row) ?? null}
      tabLink={tabLink}
    />
  );

  return (
    // `Table` wraps itself in an `overflow-auto` box, so wide content scrolls
    // inside the tab and the page never overflows at 375px.
    // Beside the map the pane is narrow, and the pinned Actions column would
    // cover a long email, so cells are tighter there and emails wrap.
    <Table
      aria-label={label}
      density="comfortable"
      className="md:group-data-[list-size=wide]/detail:[--table-cell-px:0.5rem] md:group-data-[list-size=wide]/detail:[--table-head-px:0.5rem]"
    >
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Seat</TableHead>
          <TableHead>Member</TableHead>
          {SHOW_MEMBERSHIP_TYPE ? <TableHead>Type</TableHead> : null}
          {showContact ? <TableHead>Contact</TableHead> : null}
          {showActions ? (
            <TableHead className={`w-12 ${ACTIONS_STICKY_CLASS} bg-white`}>
              <span className="sr-only">Actions</span>
            </TableHead>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {seated.map((row) =>
          renderRow(row, `seat-${row.seatNumber ?? "none"}`),
        )}
        {unassigned.length > 0 ? (
          <>
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={columnCount}
                className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
              >
                Unassigned
              </TableCell>
            </TableRow>
            {unassigned.map((row, i) =>
              renderRow(row, `unassigned-${row.occupant?.VRCNUM ?? i}`),
            )}
          </>
        ) : null}
      </TableBody>
    </Table>
  );
}

interface SeatRowProps {
  row: SeatRosterRow;
  showContact: boolean;
  /** undefined: no Actions column; null: column present, nothing for this row. */
  actions?: React.ReactNode;
  /** A vacant row's action: in the Contact cell, else beside the vacancy text. */
  vacancyAction?: React.ReactNode;
  tabLink?: TabLink;
}

function SeatRow({
  row,
  showContact,
  actions,
  vacancyAction,
  tabLink,
}: SeatRowProps) {
  const name = row.occupant
    ? personName(row.occupant)
    : null;
  // Every petitioned/appointed display goes through this one helper
  // (leader-petition-visibility group C is unresolved).
  const petition = seatPetitionDisplay(row);
  const exitBadge = (
    <StatusBadge tone="warning" className={tabLink && "underline"}>
      Exit reported – pending
    </StatusBadge>
  );
  const vacancyLabel =
    petition.vacancyLabel !== null ? (
      <span className="text-muted-foreground">{petition.vacancyLabel}</span>
    ) : null;
  // A vacant row's empty Contact cell holds its action, when that column shows.
  const actionBesideVacancy = !showContact || row.contact !== undefined;

  return (
    <TableRow
      className={
        petition.petitionedVacant
          ? "bg-amber-50"
          : undefined
      }
    >
      <TableCell>{row.seatNumber ?? "—"}</TableCell>
      <TableCell>
        {vacancyLabel !== null ? (
          vacancyAction && actionBesideVacancy ? (
            // Wraps the button under the text when the cell is narrow.
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {vacancyLabel}
              {vacancyAction}
            </div>
          ) : (
            vacancyLabel
          )
        ) : row.occupant?.pendingExitReport ? (
          // Still ACTIVE and seated until an Admin confirms the report.
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{name}</span>
            {tabLink ? (
              <Link
                {...tabLink("pending")}
                className="rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                {exitBadge}
                <span className="sr-only"> for {name}</span>
              </Link>
            ) : (
              exitBadge
            )}
          </div>
        ) : (
          name
        )}
      </TableCell>
      {SHOW_MEMBERSHIP_TYPE ? (
        <TableCell>{petition.membershipTypeLabel}</TableCell>
      ) : null}
      {showContact ? (
        <TableCell className="text-sm text-muted-foreground">
          {row.contact ? (
            <div className="flex flex-col">
              <span className="md:group-data-[list-size=wide]/detail:[overflow-wrap:anywhere]">
                {row.contact.email ?? "—"}
              </span>
              <span>{row.contact.phone ?? "—"}</span>
            </div>
          ) : (
            (vacancyAction ?? "—")
          )}
        </TableCell>
      ) : null}
      {actions !== undefined ? (
        <TableCell
          className={`text-right ${ACTIONS_STICKY_CLASS} ${
            petition.petitionedVacant
              ? "bg-amber-50"
              : "bg-white"
          }`}
        >
          {actions}
        </TableCell>
      ) : null}
    </TableRow>
  );
}
