"use client";
/** Roster tab (plan §7.1): the selected committee's seat table. */
import React, { useContext, useMemo } from "react";
import { PrivilegeLevel } from "@prisma/client";
import { committeeLabelParts } from "@voter-file-tool/shared-validators";

import { GlobalContext } from "~/components/providers/GlobalContext";
import { RowActionMenu } from "~/components/ui/row-action-menu";
import { hasPrivilegeFor } from "~/lib/utils";
import type { SeatRosterRow } from "~/lib/validations/committee";
import { CommitteeSeatTable } from "../../CommitteeRosterTable";
import { VacantSeatButton } from "./roster/VacantSeatButton";
import { committeeRefFrom } from "../committeeAction";
import { rosterRowActions, rosterRowKey as rowKey } from "./roster/rowActions";
import type { CommitteeTabProps } from "./types";
import { personName } from "~/lib/personName";

/** Only when rendered outside `CommitteeTabs` (which always passes `onAction`). */
const noop = () => undefined;

/** e.g. "Actions for seat 2", "Add member for seat 2", "Actions for Sam Loose". */
function rowActionLabel(row: SeatRosterRow, action: string): string {
  if (row.seatNumber !== null) return `${action} for seat ${row.seatNumber}`;
  const name = row.occupant
    ? personName(row.occupant)
    : "unassigned member";
  return `${action} for ${name}`;
}

export function RosterTab({
  detail,
  onAction = noop,
  tabLink,
}: CommitteeTabProps) {
  // Client visibility only (skills/auth-check-patterns). Contact is already
  // absent from `detail` below Admin; the acting privilege additionally hides
  // it from a Developer simulating a lower role.
  const { actingPrivilege } = useContext(GlobalContext);
  const isAdmin = hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin);
  const committee = useMemo(
    () => committeeRefFrom(detail.committee),
    [detail.committee],
  );

  // A vacant seat's action sits beside the vacancy text; the pinned Actions
  // column holds only occupied rows' menus, so it stays icon-wide on phones.
  const renderVacancyAction = (row: SeatRosterRow) => {
    if (row.occupant !== null) return null;
    const [item] = rosterRowActions(row, committee, actingPrivilege);
    if (!item) return null;
    return (
      <VacantSeatButton
        label={rowActionLabel(row, item.label)}
        rowKey={rowKey(row)}
        item={item}
        onAction={onAction}
      />
    );
  };

  const renderRowActions = (row: SeatRosterRow) => {
    if (row.occupant === null) return null;
    const items = rosterRowActions(row, committee, actingPrivilege);
    if (items.length === 0) return null;
    // The menu only dispatches the action, with the trigger to return focus
    // to; the workspace opens the drawer.
    return (
      <RowActionMenu
        label={rowActionLabel(row, "Actions")}
        data-row-action={rowKey(row)}
        items={items.map((item) => ({
          key: item.action.kind,
          label: item.label,
          onSelect: (trigger) => onAction(item.action, trigger),
        }))}
      />
    );
  };

  return (
    <section aria-labelledby="roster-tab-heading" className="space-y-3 p-4">
      <h3 id="roster-tab-heading" className="text-base font-semibold">
        Roster
      </h3>
      {detail.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          This committee has no seats or members yet.
        </p>
      ) : (
        <CommitteeSeatTable
          rows={detail.rows}
          isAdmin={isAdmin}
          label={`Seats for ${committeeLabelParts(detail.committee).join(" ")}`}
          renderRowActions={renderRowActions}
          renderVacancyAction={renderVacancyAction}
          tabLink={tabLink}
        />
      )}
    </section>
  );
}
