"use client";
import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { committeeLabel } from "~/lib/committees/committeeRef";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { fullName } from "~/lib/voterSummary";
import { CommitteeMembershipBadge } from "./CommitteeMembershipBadge";
import { VoterCard } from "./VoterCard";
import { focusVoterRow } from "./VoterResultList";

const linkClass =
  "inline-flex max-w-full items-center gap-1 rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";

const workspaceHref = (patch: Parameters<typeof buildWorkspaceHref>[2]) =>
  buildWorkspaceHref("/committees", new URLSearchParams(), patch);

/**
 * A search result's details: `VoterCard` plus links into the committees
 * workspace, to the voter's seat if they are a member and to their own ED's
 * committee otherwise (or as well, when they serve somewhere else).
 *
 * `VoterCard`'s `status` and `actions` slots are where ui-makeover/21 adds
 * "Pending for ED N" and its propose/add action.
 */
export function VoterDetail({
  record,
  showCommittees,
  showName,
}: {
  record: RecordSearchResult;
  /** Show the committees the server sent (the acting role is Leader or up). */
  showCommittees: boolean;
  /** False in a sheet titled with the voter's name. */
  showName?: boolean;
}) {
  const member = showCommittees ? record.activeCommittee : undefined;
  const home = showCommittees ? record.homeCommittee : undefined;

  return (
    <VoterCard
      record={record}
      showName={showName}
      status={
        member && (
          <div>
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
          </div>
        )
      }
      actions={
        home &&
        home.committeeListId !== member?.committeeListId && (
          <div>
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
}: {
  /** Keep passing the voter while the sheet closes, so it doesn't empty mid-animation. */
  record: RecordSearchResult | undefined;
  open: boolean;
  onClose: () => void;
  showCommittees?: boolean;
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
                {fullName(record)}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Voter details
              </SheetDescription>
            </SheetHeader>
            <VoterDetail
              record={record}
              showCommittees={showCommittees}
              showName={false}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
