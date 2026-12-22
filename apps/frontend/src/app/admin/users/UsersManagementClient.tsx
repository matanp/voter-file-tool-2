"use client";

/**
 * Tab shell for User Management: Users (jurisdiction scope) and Invite New Users.
 */

import React, { useState } from "react";
import Link from "next/link";
import { PrivilegeLevel } from "@prisma/client";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import type { AreaLinkRequest } from "./areaLink";
import { AreaLinkPanel, type SavedGrant } from "./AreaLinkPanel";
import { UsersClient } from "./UsersClient";
import { InviteManagement } from "./InviteManagement";
import type {
  JurisdictionMeta,
  TermOption,
  UserWithJurisdictions,
} from "./page";

interface UsersManagementClientProps {
  areaLink: AreaLinkRequest | null;
  activeTermId: string | null;
  users: UserWithJurisdictions[];
  jurisdictionMeta: JurisdictionMeta | null;
  terms: TermOption[];
}

type UsersTab = "users" | "invite-new-users";

export function UsersManagementClient({
  areaLink,
  activeTermId,
  users,
  jurisdictionMeta,
  terms,
}: UsersManagementClientProps) {
  const [tab, setTab] = useState<UsersTab>(
    areaLink?.showOpenInvites ? "invite-new-users" : "users",
  );
  const [saved, setSaved] = useState<SavedGrant | null>(null);
  const area = areaLink?.area ?? null;
  // Once the area is given to someone, the forms stop offering it.
  const prefillArea = saved ? null : area;

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as UsersTab)}
      className="w-full"
    >
      {areaLink && (
        <div className="mb-6">
          <AreaLinkPanel
            request={areaLink}
            saved={saved}
            hasLeaders={users.some(
              (user) => user.privilegeLevel === PrivilegeLevel.Leader,
            )}
            onChooseExisting={() => setTab("users")}
            onChooseInvite={() => setTab("invite-new-users")}
          />
        </div>
      )}
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="users">Users</TabsTrigger>
        <TabsTrigger value="invite-new-users">Invite New Users</TabsTrigger>
      </TabsList>
      <TabsContent value="users">
        {activeTermId != null && jurisdictionMeta != null ? (
          <UsersClient
            users={users}
            activeTermId={activeTermId}
            jurisdictionMeta={jurisdictionMeta}
            prefillArea={prefillArea}
            onSaved={setSaved}
          />
        ) : (
          <Alert variant="warning">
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
      </TabsContent>
      <TabsContent value="invite-new-users">
        <InviteManagement
          terms={terms}
          jurisdictionMeta={jurisdictionMeta}
          activeTermId={activeTermId}
          prefillArea={prefillArea}
          openInvitesFor={areaLink?.showOpenInvites ? area : null}
          onSaved={setSaved}
        />
      </TabsContent>
    </Tabs>
  );
}
