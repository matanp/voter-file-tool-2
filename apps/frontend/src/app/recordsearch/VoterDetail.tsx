"use client";
import React, { useId } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import { Button } from "~/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { StatusBadge } from "~/components/ui/status-badge";
import { committeeLabel } from "~/lib/committees/committeeRef";
import type {
  RecordSearchHomeCommittee,
  RecordSearchResult,
} from "~/lib/recordSearch";
import { personName } from "~/lib/personName";
import { CommitteeMembershipBadge } from "./CommitteeMembershipBadge";
import {
  VOTER_COMMITTEE_STATUS_ID,
  type VoterCommitteeAction,
} from "./useVoterCommitteeAction";
import { VoterCard } from "./VoterCard";
import { focusVoterRow } from "./VoterResultList";

const linkClass =
  "inline-flex max-w-full items-center gap-1 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

const workspaceHref = (patch: Parameters<typeof buildWorkspaceHref>[2]) =>
  buildWorkspaceHref("/committees", new URLSearchParams(), patch);

/** "Propose for ED 6" or "Add to ED 6"; disabled, with the reason, when no seat is open. */
function CommitteeActionButton({
  record,
  home,
  action,
}: {
  record: RecordSearchResult;
  home: RecordSearchHomeCommittee;
  action: VoterCommitteeAction;
}) {
  const noteId = useId();
  const full = home.openSeats === 0;
  const loading = action.loadingId === record.VRCNUM;
  const failed = action.failedId === record.VRCNUM;
  const ed = `ED ${home.electionDistrict}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        type="button"
        size="sm"
        disabled={full}
        aria-describedby={full ? noteId : undefined}
        // Not `disabled`, which would drop focus while the committee loads.
        aria-disabled={loading || undefined}
        aria-busy={loading || undefined}
        onClick={(event) => {
          if (!loading) action.start(record, event.currentTarget);
        }}
      >
        {action.verb} {ed}
      </Button>
      {full && (
        <p id={noteId} className="text-slate-600">
          {ed} has no open seat
        </p>
      )}
      {failed && (
        <p role="alert" className="text-red-700">
          Couldn&apos;t load {ed}. Try again.
        </p>
      )}
    </div>
  );
}

/**
 * A search result's details: `VoterCard` plus what the voter has to do with the
 * committees. A member's badge links to their seat, "Pending for ED N" to that
 * ED's Pending tab, and there's a link to their own ED's committee when neither
 * already goes there. A voter with no seat and no pending submission can be
 * proposed for, or added to, their own ED (`committeeAction`).
 */
export function VoterDetail({
  record,
  showCommittees,
  committeeAction,
  showName,
}: {
  record: RecordSearchResult;
  /** Show the committees the server sent (the acting role is Leader or up). */
  showCommittees: boolean;
  /** Offers "Propose for ED N" / "Add to ED N"; from `useVoterCommitteeAction`. */
  committeeAction?: VoterCommitteeAction;
  /** False in a sheet titled with the voter's name. */
  showName?: boolean;
}) {
  const member = showCommittees ? record.activeCommittee : undefined;
  const pending = showCommittees ? (record.pendingCommittees ?? []) : [];
  const home = showCommittees ? record.homeCommittee : undefined;
  const homeLinked = [member, ...pending].some(
    (c) => c && c.committeeListId === home?.committeeListId,
  );

  return (
    <VoterCard
      record={record}
      showName={showName}
      status={
        (member ?? pending.length > 0) && (
          <div
            id={VOTER_COMMITTEE_STATUS_ID}
            className="flex flex-col items-start gap-1"
          >
            {member && (
              <Link
                href={workspaceHref({
                  committee: member.committeeListId,
                  tab: "roster",
                })}
                className={linkClass}
              >
                <CommitteeMembershipBadge committee={member} />
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />
              </Link>
            )}
            {pending.map((committee) => (
              <Link
                key={committee.committeeListId}
                href={workspaceHref({
                  committee: committee.committeeListId,
                  tab: "pending",
                })}
                title={committeeLabel(committee)}
                className={linkClass}
              >
                <StatusBadge tone="warning">
                  Pending for ED {committee.electionDistrict}
                </StatusBadge>
                <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden />
              </Link>
            ))}
          </div>
        )
      }
      actions={
        home &&
        !homeLinked && (
          <div className="space-y-2">
            {committeeAction && !member && pending.length === 0 && (
              <CommitteeActionButton
                record={record}
                home={home}
                action={committeeAction}
              />
            )}
            <Link
              href={workspaceHref({ committee: home.committeeListId })}
              className={`${linkClass} text-slate-700 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900`}
            >
              Their ED&apos;s committee: {committeeLabel(home)}
              <ChevronRight
                className="h-4 w-4 shrink-0 text-slate-400"
                aria-hidden
              />
            </Link>
          </div>
        )
      }
    />
  );
}

/**
 * `VoterDetail` in a right-hand sheet (the full screen on phones), titled with
 * the voter's name. Closing it returns focus to the voter's `VoterResultList` row.
 */
export function VoterDetailSheet({
  record,
  open,
  onClose,
  showCommittees = false,
  committeeAction,
}: {
  /** Keep passing the voter while the sheet closes, so it doesn't empty mid-animation. */
  record: RecordSearchResult | undefined;
  open: boolean;
  onClose: () => void;
  showCommittees?: boolean;
  committeeAction?: VoterCommitteeAction;
}) {
  return (
    <Sheet
      open={open && record !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusVoterRow(record?.VRCNUM);
        }}
      >
        {record && (
          <>
            <SheetHeader className="border-b px-4 py-3 pr-12 text-left">
              <SheetTitle className="break-words text-base">
                {personName(record)}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Voter details
              </SheetDescription>
            </SheetHeader>
            <VoterDetail
              record={record}
              showCommittees={showCommittees}
              committeeAction={committeeAction}
              showName={false}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
