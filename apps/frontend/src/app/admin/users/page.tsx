/**
 * SRS 3.1 — Admin users page: list every account, manage jurisdiction assignments and revoke access.
 */

import React from "react";
import type { PrivilegeLevel } from "@prisma/client";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import { SESSION_MAX_AGE } from "~/lib/sessionLimits";
import prisma from "~/lib/prisma";
import { parseAreaLink } from "./areaLink";
import { UsersManagementClient } from "./UsersManagementClient";

export type UserWithJurisdictions = {
  id: string;
  name: string | null;
  email: string;
  privilegeLevel: PrivilegeLevel;
  /** False when they hold no grant and aren't signed in anywhere. */
  hasAccess: boolean;
  jurisdictions: Array<{
    id: string;
    cityTown: string;
    legDistrict: number | null;
    createdAt: string;
  }>;
};

export type JurisdictionMeta = {
  cityTowns: string[];
  /** Empty for a town without legislative districts. */
  legDistrictsByCity: Record<string, number[]>;
};

export type TermOption = {
  id: string;
  label: string;
  isActive: boolean;
};

type SearchParams = Record<string, string | string[] | undefined>;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  return (
    <AdminUsersContent
      params={await searchParams}
      currentUserId={access.userId}
    />
  );
}

async function AdminUsersContent({
  params,
  currentUserId,
}: {
  params: SearchParams;
  currentUserId: string;
}) {
  let activeTermId: string | null = null;
  try {
    activeTermId = await getActiveTermId();
  } catch {
    // No active term
  }

  let jurisdictionMeta: JurisdictionMeta | null = null;

  // Terms are listed for display labels; Leader invite scope is pinned to the active term.
  const terms: TermOption[] = (
    await prisma.committeeTerm.findMany({
      orderBy: { startDate: "desc" },
      select: { id: true, label: true, isActive: true },
    })
  ).map((t) => ({ id: t.id, label: t.label, isActive: t.isActive }));

  const [fetchedUsers, grants] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ privilegeLevel: "asc" }, { email: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        privilegeLevel: true,
        sessions: {
          // authAdapter ends sessions idle for longer than this, whatever `expires` says.
          where: {
            expires: { gt: new Date() },
            updatedAt: { gt: new Date(Date.now() - SESSION_MAX_AGE * 1000) },
          },
          select: { userId: true },
          take: 1,
        },
        jurisdictions: {
          select: {
            id: true,
            cityTown: true,
            legDistrict: true,
            createdAt: true,
            termId: true,
          },
        },
      },
    }),
    prisma.privilegedUser.findMany({ select: { email: true } }),
  ]);
  const grantedEmails = new Set(grants.map((grant) => grant.email));
  const users: UserWithJurisdictions[] = fetchedUsers.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    privilegeLevel: u.privilegeLevel,
    hasAccess: grantedEmails.has(u.email) || u.sessions.length > 0,
    jurisdictions: u.jurisdictions
      .filter((j) => j.termId === activeTermId)
      .map((j) => ({
        id: j.id,
        cityTown: j.cityTown,
        legDistrict: j.legDistrict,
        createdAt: j.createdAt.toISOString(),
      })),
  }));

  if (activeTermId != null) {
    const committeeLists = await prisma.committeeList.findMany({
      where: { termId: activeTermId },
      select: { cityTown: true, legDistrict: true },
    });

    const cityTowns = [...new Set(committeeLists.map((c) => c.cityTown))].sort();
    const legDistrictsByCity: Record<string, number[]> = {};
    for (const c of committeeLists) {
      if (!legDistrictsByCity[c.cityTown]) {
        legDistrictsByCity[c.cityTown] = [];
      }
      if (
        hasLegDistrict(c) &&
        !legDistrictsByCity[c.cityTown]!.includes(c.legDistrict)
      ) {
        legDistrictsByCity[c.cityTown]!.push(c.legDistrict);
      }
    }
    for (const arr of Object.values(legDistrictsByCity)) {
      arr.sort((a, b) => a - b);
    }

    jurisdictionMeta = {
      cityTowns,
      legDistrictsByCity,
    };
  }

  const areaLink =
    jurisdictionMeta &&
    parseAreaLink(
      { get: (name) => [params[name]].flat()[0] ?? null },
      jurisdictionMeta,
    );

  const startOnInvites = [params.tab].flat()[0] === "invites";

  return (
    <div className="w-full p-6 space-y-6">
      <div>
        <h1 className="primary-header">User Management</h1>
        <p className="text-muted-foreground">
          See each account&apos;s access, assign jurisdictions to Leaders and
          revoke access, or create and manage pending signup invites.
        </p>
      </div>
      <UsersManagementClient
        // The forms read the link only when they mount, so a different link needs new ones.
        key={JSON.stringify([areaLink, startOnInvites])}
        areaLink={areaLink}
        startOnInvites={startOnInvites}
        currentUserId={currentUserId}
        activeTermId={activeTermId}
        users={users}
        jurisdictionMeta={jurisdictionMeta}
        terms={terms}
      />
    </div>
  );
}
