"use client";
/**
 * "Propose for ED N" (Leader) and "Add to ED N" (Admin) on the Voters page
 * (ui-makeover/21): opens the committees workspace's own action drawer with the
 * voter and their ED's committee already chosen.
 *
 * The drawer belongs to the page, not to the voter's pane or sheet, so a phone
 * turned sideways (which swaps one for the other) keeps a half-filled form.
 */
import React, { useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PrivilegeLevel } from "@prisma/client";

import {
  committeeRefFrom,
  type CommitteeAction,
} from "~/app/committees/workspace/committeeAction";
import { CommitteeActionDrawer } from "~/app/committees/workspace/drawer/CommitteeActionDrawer";
import { fetchCommitteeDetail } from "~/app/committees/workspace/useCommitteeDetail";
import { buildWorkspaceHref } from "~/app/committees/workspace/workspaceUrlState";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { ToastAction } from "~/components/ui/toast";
import type { RecordSearchResult } from "~/lib/recordSearch";
import { hasPrivilegeFor } from "~/lib/utils";
import type { CommitteeDetailResponse } from "~/lib/validations/committee";

/** On the element that holds a voter's committee links, which replace the button once it's used. */
export const VOTER_COMMITTEE_STATUS_ID = "voter-committee-status";
/** Longer than a plain success toast: there's a link in it to reach. */
const TOAST_WITH_LINK_MS = 10_000;

export type VoterCommitteeAction = {
  /** Admins add directly; Leaders propose. */
  verb: "Propose for" | "Add to";
  start: (record: RecordSearchResult, trigger: HTMLElement) => void;
  /** The voter whose committee is loading before the drawer opens. */
  loadingId: string | null;
  /** The voter whose committee couldn't be loaded. */
  failedId: string | null;
};

type Opened = {
  action: CommitteeAction;
  detail: CommitteeDetailResponse;
  voterId: string;
  trigger: HTMLElement;
};

export function useVoterCommitteeAction({
  selectedId,
  onPlaced,
}: {
  /** The voter on screen; choosing another drops a drawer that hasn't opened yet. */
  selectedId: string | undefined;
  /** The voter now has a pending submission for, or a seat on, their ED's committee. */
  onPlaced: (voterId: string, outcome: "submitted" | "seated") => void;
}): { committeeAction: VoterCommitteeAction; drawer: React.ReactNode } {
  const { actingPrivilege } = useContext(GlobalContext);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  // Kept while the drawer animates closed.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [open, setOpen] = useState(false);

  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      setLoadingId(null);
      setFailedId(null);
    },
    [selectedId],
  );

  const start: VoterCommitteeAction["start"] = (record, trigger) => {
    const home = record.homeCommittee;
    if (!home) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoadingId(record.VRCNUM);
    setFailedId(null);
    fetchCommitteeDetail(home.committeeListId, controller.signal).then(
      (detail) => {
        if (controller.signal.aborted) return;
        setLoadingId(null);
        setOpened({
          action: {
            kind: "add-member",
            committee: committeeRefFrom(detail.committee),
            candidate: record,
          },
          detail,
          voterId: record.VRCNUM,
          trigger,
        });
        setOpen(true);
      },
      () => {
        if (controller.signal.aborted) return;
        setLoadingId(null);
        setFailedId(record.VRCNUM);
      },
    );
  };

  return {
    committeeAction: {
      verb: hasPrivilegeFor(actingPrivilege, PrivilegeLevel.Admin)
        ? "Add to"
        : "Propose for",
      start,
      loadingId,
      failedId,
    },
    drawer: opened && (
      <CommitteeActionDrawer
        action={open ? opened.action : null}
        detail={opened.detail}
        onClose={() => setOpen(false)}
        onComplete={(seatedMemberId) =>
          onPlaced(
            opened.voterId,
            seatedMemberId === undefined ? "submitted" : "seated",
          )
        }
        returnFocusTo={opened.trigger}
        fallbackFocus={() =>
          document.querySelector<HTMLElement>(`#${VOTER_COMMITTEE_STATUS_ID} a`)
        }
        successToast={(mode) => {
          const { committeeListId, electionDistrict } = opened.detail.committee;
          const added = mode === "add";
          return {
            title: added
              ? `Member added to ED ${electionDistrict}`
              : `Candidate submitted for ED ${electionDistrict}`,
            duration: TOAST_WITH_LINK_MS,
            action: (
              <ToastAction
                asChild
                altText={`Open ED ${electionDistrict} in Committees`}
              >
                <Link
                  href={buildWorkspaceHref("/committees", new URLSearchParams(), {
                    committee: committeeListId,
                    tab: added ? "roster" : "pending",
                  })}
                >
                  {added ? "View roster" : "View pending"}
                </Link>
              </ToastAction>
            ),
          };
        }}
      />
    ),
  };
}
