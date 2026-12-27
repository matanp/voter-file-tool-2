"use client";

/**
 * Tab shell for User Management: Users (jurisdiction scope) and Invite New Users.
 */

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrivilegeLevel } from "@prisma/client";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { coversArea, type AreaLinkRequest } from "./areaLink";
import { AreaLinkPanel, SavedPanel, type SavedGrant } from "./AreaLinkPanel";
import { UsersClient } from "./UsersClient";
import { InviteManagement } from "./InviteManagement";
import type {
  JurisdictionMeta,
  TermOption,
  UserWithJurisdictions,
} from "./page";

interface UsersManagementClientProps {
  areaLink: AreaLinkRequest | null;
  /** Opens on the invites, list first, as `INVITES_HREF` asks. */
  startOnInvites?: boolean;
  currentUserId: string;
  activeTermId: string | null;
  users: UserWithJurisdictions[];
  jurisdictionMeta: JurisdictionMeta | null;
  terms: TermOption[];
}

/**
 * True from a change to anyone's jurisdictions or access until the page's data catches up. It outlives the
 * page because leaving cancels a refresh in progress, and the Back button then restores the old data.
 */
let usersAreStale = false;

type UsersTab = "users" | "invite-new-users";

export function UsersManagementClient({
  areaLink,
  startOnInvites = false,
  currentUserId,
  activeTermId,
  users,
  jurisdictionMeta,
  terms,
}: UsersManagementClientProps) {
  const [tab, setTab] = useState<UsersTab>(
    startOnInvites || areaLink?.showOpenInvites ? "invite-new-users" : "users",
  );
  // The tab whose content should take focus. Only the open tab is mounted, so its content does the
  // focusing, then clears this so that a later visit to the tab doesn't focus it again.
  const [jumpTo, setJumpTo] = useState<UsersTab | null>(null);
  const chooseTab = (next: UsersTab) => {
    setTab(next);
    setJumpTo(next);
  };
  const endJump = () => setJumpTo(null);
  const router = useRouter();
  const shownUsers = useRef(users);
  useEffect(() => {
    if (shownUsers.current !== users) {
      shownUsers.current = users;
      usersAreStale = false;
    } else if (usersAreStale) {
      router.refresh();
    }
  }, [users, router]);
  const refreshUsers = () => {
    usersAreStale = true;
    router.refresh();
  };

  const [grants, setGrants] = useState<SavedGrant[]>([]);
  // Kept from the first render: a refresh sends an equal but new object, which the forms
  // would take for an area freed by an undo.
  const [area] = useState(areaLink?.area ?? null);
  const lastGrant = grants.at(-1);
  // Once the link's area is given to someone, the forms stop offering it.
  const areaGiven =
    area !== null && grants.some((g) => coversArea(g.jurisdictions, area));
  const prefillArea = areaGiven ? null : area;
  const addGrant = (grant: SavedGrant) => setGrants((prev) => [...prev, grant]);
  // `users` still has a removed assignment until the refresh lands.
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const dropGrant = (id: string) => {
    setGrants((prev) => prev.filter((grant) => grant.id !== id));
    setRemovedIds((prev) => [...prev, id]);
  };
  const leaders = users
    .filter((user) => user.privilegeLevel === PrivilegeLevel.Leader)
    .map((user) => ({
      ...user,
      jurisdictions: user.jurisdictions.filter(
        (j) => !removedIds.includes(j.id),
      ),
    }));

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as UsersTab)}
      className="w-full"
    >
      {areaLink && (
        <div className="mb-6 space-y-4">
          {lastGrant && <SavedPanel saved={lastGrant} linkedArea={area} />}
          {!areaGiven && (
            <AreaLinkPanel
              request={areaLink}
              leaders={leaders}
              onChooseExisting={() => chooseTab("users")}
              onChooseInvite={() => chooseTab("invite-new-users")}
            />
          )}
        </div>
      )}
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="users">Users</TabsTrigger>
        <TabsTrigger value="invite-new-users">Invite New Users</TabsTrigger>
      </TabsList>
      <TabsContent value="users">
        {activeTermId === null && (
          <Alert variant="warning" className="mb-4">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Active term required</AlertTitle>
            <AlertDescription>
              Jurisdiction management requires an active committee term.{" "}
              <Link
                href="/admin/terms"
                className="font-medium underline underline-offset-4"
              >
                Activate a term in Admin → Terms
              </Link>
              .
            </AlertDescription>
          </Alert>
        )}
        <UsersClient
          users={users}
          currentUserId={currentUserId}
          activeTermId={activeTermId}
          jurisdictionMeta={jurisdictionMeta}
          prefillArea={prefillArea}
          showSavedNote={!areaLink}
          focusLeaders={jumpTo === "users"}
          onFocused={endJump}
          onSaved={addGrant}
          onRemoved={dropGrant}
          onChanged={refreshUsers}
          onReviewInvites={() => setTab("invite-new-users")}
        />
      </TabsContent>
      <TabsContent value="invite-new-users">
        <InviteManagement
          terms={terms}
          jurisdictionMeta={jurisdictionMeta}
          activeTermId={activeTermId}
          prefillArea={prefillArea}
          showSavedNote={!areaLink}
          startInvite={jumpTo === "invite-new-users"}
          onInviteStarted={endJump}
          openInvitesFor={areaLink?.showOpenInvites ? area : null}
          listFirst={startOnInvites || undefined}
          onSaved={addGrant}
          onRemoved={dropGrant}
        />
      </TabsContent>
    </Tabs>
  );
}
