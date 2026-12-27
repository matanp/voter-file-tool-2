"use client";

/**
 * SRS 3.1 — Admin users client: every account, with jurisdiction management and revoking access.
 */

import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { PrivilegeLevel } from "@prisma/client";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { GlobalContext } from "~/components/providers/GlobalContext";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "~/components/ui/dialog";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { formatInstantDateNumeric } from "~/lib/dateUtils";
import { privilegeLabel } from "~/lib/invites/display";
import { hasPrivilegeFor } from "~/lib/utils";
import type { UserWithJurisdictions, JurisdictionMeta } from "./page";
import { readableErrorMessage } from "~/lib/apiError";
import { areaDistrictChoice, coversArea, type AreaLink } from "./areaLink";
import type { SavedGrant } from "./AreaLinkPanel";
import { CommitteesAreaLink, SavedNote } from "./CommitteesAreaLink";
import { RevokeAccessDialog } from "./RevokeAccessDialog";
import {
  DISTRICT_NEEDED_MESSAGE,
  districtItems,
  parseDistrictChoice,
} from "./districtChoice";

type JurisdictionRow = UserWithJurisdictions["jurisdictions"][number];

interface UsersClientProps {
  users: UserWithJurisdictions[];
  currentUserId: string;
  /** Null, like `jurisdictionMeta`, when no term is active: jurisdictions can't be managed then. */
  activeTermId: string | null;
  jurisdictionMeta: JurisdictionMeta | null;
  /** Fills in the form each time a Leader is opened. */
  prefillArea?: AreaLink | null;
  /** Says beside the form what was just saved, for a page with no `SavedPanel`. */
  showSavedNote?: boolean;
  /** Moves focus to the table and scrolls to its first Leader, then calls `onFocused`. */
  focusLeaders?: boolean;
  onFocused?: () => void;
  onSaved?: (grant: SavedGrant) => void;
  onRemoved?: (jurisdictionId: string) => void;
  /** Called after any assignment is added or removed, or access is revoked. */
  onChanged?: () => void;
  onReviewInvites?: () => void;
}

type AssignJurisdictionPayload = {
  userId: string;
  cityTown: string;
  legDistrict?: number;
  termId: string;
};

type AssignJurisdictionResponse = {
  success: true;
  jurisdiction: {
    id: string;
    userId: string;
    cityTown: string;
    legDistrict: number | null;
    createdAt: string;
  };
};

export function UsersClient({
  users: initialUsers,
  currentUserId,
  activeTermId,
  jurisdictionMeta,
  prefillArea = null,
  showSavedNote = false,
  focusLeaders = false,
  onFocused,
  onSaved,
  onRemoved,
  onChanged,
  onReviewInvites,
}: UsersClientProps) {
  const { cityTowns = [], legDistrictsByCity = {} } = jurisdictionMeta ?? {};
  const { actingPrivilege } = useContext(GlobalContext);
  const { toast } = useToast();
  const [users, setUsers] = useState<UserWithJurisdictions[]>(initialUsers);
  const [lastInitialUsers, setLastInitialUsers] = useState(initialUsers);
  if (initialUsers !== lastInitialUsers) {
    setLastInitialUsers(initialUsers);
    setUsers(initialUsers);
  }
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [addCity, setAddCity] = useState<string>("");
  const [addLegDistrict, setAddLegDistrict] = useState<string>("");
  const [addForUserId, setAddForUserId] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<SavedGrant | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState<{
    userId: string;
    jurisdiction: JurisdictionRow;
  } | null>(null);
  const [revoking, setRevoking] = useState<UserWithJurisdictions | null>(null);
  // The row being deleted. The dialog can be closed, or opened for another row, before the reply.
  const removing = useRef<typeof removeConfirm>(null);

  const tableRef = useRef<HTMLDivElement>(null);
  const firstLeaderRef = useRef<HTMLTableRowElement>(null);
  const firstLeaderId = users.find(
    (u) => u.privilegeLevel === PrivilegeLevel.Leader,
  )?.id;
  useEffect(() => {
    if (!focusLeaders) return;
    // Focusable only for the jump: otherwise a click on any cell would focus and ring the table.
    if (tableRef.current) tableRef.current.tabIndex = -1;
    tableRef.current?.focus({ preventScroll: true });
    firstLeaderRef.current?.scrollIntoView({ block: "center" });
    onFocused?.();
  }, [focusLeaders, onFocused]);

  // While a form is open, an undo can free the link's area, and a save started elsewhere can give
  // it out. Follow that only if the form is blank, or still holds the area it was filled in with.
  const [lastPrefillArea, setLastPrefillArea] = useState(prefillArea);
  if (prefillArea !== lastPrefillArea) {
    setLastPrefillArea(prefillArea);
    const untouched =
      addCity === (lastPrefillArea?.cityTown ?? "") &&
      addLegDistrict === areaDistrictChoice(lastPrefillArea);
    if (expandedUserId && untouched) {
      setAddCity(prefillArea?.cityTown ?? "");
      setAddLegDistrict(areaDistrictChoice(prefillArea));
    }
  }

  const assignMutation = useApiMutation<
    AssignJurisdictionResponse,
    AssignJurisdictionPayload
  >("/api/admin/jurisdictions", "POST", {
    onSuccess: (data, payload) => {
      toast({ title: "Jurisdiction assigned", variant: "success" });
      onChanged?.();
      const j = data.jurisdiction;
      const targetUserId = payload?.userId;
      setUsers((prev) =>
        prev.map((u) =>
          targetUserId != null && u.id === targetUserId
            ? {
                ...u,
                jurisdictions: [
                  ...u.jurisdictions,
                  {
                    id: j.id,
                    cityTown: j.cityTown,
                    legDistrict: j.legDistrict,
                    createdAt:
                      typeof j.createdAt === "string"
                        ? j.createdAt
                        : new Date(j.createdAt).toISOString(),
                  },
                ],
              }
            : u,
        ),
      );
      // Another Leader's form may have been opened while this one was saving.
      if (expandedUserId === targetUserId) {
        const areaLeft =
          prefillArea && !coversArea([j], prefillArea) ? prefillArea : null;
        setAddCity(areaLeft?.cityTown ?? "");
        setAddLegDistrict(areaDistrictChoice(areaLeft));
      }
      const recipient = users.find((u) => u.id === targetUserId);
      if (recipient) {
        const grant: SavedGrant = {
          id: j.id,
          recipient: recipient.name ?? recipient.email,
          kind: "assigned",
          jurisdictions: [
            { cityTown: j.cityTown, legDistrict: j.legDistrict },
          ],
        };
        setLastSaved(grant);
        onSaved?.(grant);
      }
    },
    onError: (err: Error) => {
      toast({
        title: "Couldn't assign the jurisdiction",
        description: readableErrorMessage(err),
        variant: "destructive",
      });
    },
  });

  const closeRemovedDialog = () =>
    setRemoveConfirm((open) =>
      open?.jurisdiction.id === removing.current?.jurisdiction.id ? null : open,
    );

  const deleteMutation = useApiMutation<{ success: true }, void>(
    "/api/admin/jurisdictions/[id]",
    "DELETE",
    {
      onSuccess: () => {
        onChanged?.();
        const removed = removing.current;
        if (!removed) return;
        toast({ title: "Jurisdiction removed", variant: "success" });
        setUsers((prev) =>
          prev.map((u) =>
            u.id === removed.userId
              ? {
                  ...u,
                  jurisdictions: u.jurisdictions.filter(
                    (j) => j.id !== removed.jurisdiction.id,
                  ),
                }
              : u,
          ),
        );
        onRemoved?.(removed.jurisdiction.id);
        closeRemovedDialog();
      },
      onError: (err: Error) => {
        toast({
          title: "Couldn't remove the jurisdiction",
          description: readableErrorMessage(err),
          variant: "destructive",
        });
        closeRemovedDialog();
      },
    },
  );

  const handleAddJurisdiction = useCallback(
    (userId: string) => {
      if (!addCity.trim() || activeTermId === null) return;
      const legDistrict = parseDistrictChoice(addLegDistrict);
      if (legDistrict === undefined) return;
      void assignMutation.mutate({
        userId,
        cityTown: addCity.trim(),
        legDistrict: legDistrict ?? undefined,
        termId: activeTermId,
      });
    },
    [addCity, addLegDistrict, activeTermId, assignMutation],
  );

  const handleRemoveClick = useCallback(
    (userId: string, jurisdiction: JurisdictionRow) => {
      setRemoveConfirm({ userId, jurisdiction });
    },
    [],
  );

  const handleRemoveConfirm = useCallback(() => {
    if (!removeConfirm) return;
    removing.current = removeConfirm;
    void deleteMutation.mutate(
      undefined,
      `/api/admin/jurisdictions/${removeConfirm.jurisdiction.id}`,
    );
  }, [removeConfirm, deleteMutation]);

  const cityItems = cityTowns.map((c) => ({ value: c, label: c }));
  const selectedUser = addForUserId ? users.find((u) => u.id === addForUserId) : null;
  const addLegDistrictValue = parseDistrictChoice(addLegDistrict);
  const districtNeeded = !!addCity && addLegDistrictValue === undefined;
  const alreadyAssigned =
    selectedUser?.jurisdictions.some(
      (j) => j.cityTown === addCity && j.legDistrict === addLegDistrictValue,
    ) ?? false;

  return (
    <div className="space-y-4">
      <div
        ref={tableRef}
        onBlur={(e) => e.currentTarget.removeAttribute("tabindex")}
        role="region"
        aria-label="Users"
        className="border rounded-lg overflow-x-auto focus:outline-none focus:ring-2 focus:ring-slate-950 focus:ring-offset-2"
      >
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="text-left p-3 font-medium">Name</th>
              <th className="text-left p-3 font-medium">Email</th>
              <th className="text-left p-3 font-medium">Role</th>
              <th className="text-left p-3 font-medium">Jurisdictions</th>
              <th className="text-left p-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const isExpanded = expandedUserId === user.id;
              const isLeader = user.privilegeLevel === PrivilegeLevel.Leader;
              const canManage = isLeader && activeTermId !== null;
              const canRevoke = user.hasAccess && user.id !== currentUserId;
              const needsDeveloper =
                hasPrivilegeFor(user.privilegeLevel, PrivilegeLevel.Admin) &&
                actingPrivilege !== PrivilegeLevel.Developer;
              const jurisdictionCount = user.jurisdictions.length;
              return (
                <React.Fragment key={user.id}>
                  <tr
                    ref={user.id === firstLeaderId ? firstLeaderRef : undefined}
                    className="border-t"
                  >
                    <td className="p-3">{user.name ?? "—"}</td>
                    <td className="p-3">{user.email}</td>
                    <td className="p-3">
                      {user.hasAccess
                        ? privilegeLabel(user.privilegeLevel)
                        : "No access"}
                    </td>
                    <td className="p-3">
                      {canManage ? jurisdictionCount : "—"}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (isExpanded) {
                                setExpandedUserId(null);
                                setAddForUserId(null);
                                setAddCity("");
                                setAddLegDistrict("");
                              } else {
                                setExpandedUserId(user.id);
                                setAddForUserId(user.id);
                                setAddCity(prefillArea?.cityTown ?? "");
                                setAddLegDistrict(
                                  areaDistrictChoice(prefillArea),
                                );
                              }
                            }}
                          >
                            {isExpanded ? "Hide" : "Manage"}
                          </Button>
                        )}
                        {canRevoke &&
                          (needsDeveloper ? (
                            <span className="text-xs text-muted-foreground">
                              Only a Developer can revoke this
                            </span>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Revoke access for ${user.name ?? user.email}`}
                              onClick={() => setRevoking(user)}
                            >
                              Revoke access
                            </Button>
                          ))}
                      </div>
                    </td>
                  </tr>
                  {isExpanded && canManage && (
                    <tr className="border-t bg-muted/20">
                      <td colSpan={5} className="p-4">
                        <Card>
                          <CardHeader className="pb-2">
                            <span className="font-medium">
                              Jurisdictions for {user.name ?? user.email}
                            </span>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            {user.jurisdictions.length === 0 ? (
                              <p className="text-muted-foreground text-sm">
                                No jurisdictions assigned. Add one below.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {user.jurisdictions.map((j) => (
                                  <div
                                    key={j.id}
                                    className="flex items-center justify-between py-2 border-b last:border-0"
                                  >
                                    <span className="text-sm">
                                      <CommitteesAreaLink
                                        cityTown={j.cityTown}
                                        legDistrict={j.legDistrict}
                                      />{" "}
                                      — assigned{" "}
                                      {formatInstantDateNumeric(j.createdAt)}
                                    </span>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() =>
                                        handleRemoveClick(user.id, j)
                                      }
                                    >
                                      Remove
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="pt-2 border-t">
                              <p className="text-sm font-medium mb-2">
                                Add jurisdiction
                              </p>
                              <div className="flex flex-wrap gap-4 items-end">
                                <div className="w-full space-y-1 sm:w-72">
                                  <Label>City/Town</Label>
                                  <ComboboxDropdown
                                    items={cityItems}
                                    initialValue={addForUserId === user.id ? addCity : ""}
                                    displayLabel="Select city"
                                    onSelect={(v) => {
                                      setAddForUserId(user.id);
                                      setAddCity(v);
                                      setAddLegDistrict("");
                                    }}
                                    clearLabel="Clear city or town"
                                    ariaLabel="City or town"
                                  />
                                </div>
                                {addCity && (
                                  <div className="w-full space-y-1 sm:w-72">
                                    <Label>Leg district</Label>
                                    <ComboboxDropdown
                                      items={districtItems(
                                        legDistrictsByCity[addCity] ?? [],
                                      )}
                                      initialValue={addForUserId === user.id ? addLegDistrict : ""}
                                      displayLabel="Select district"
                                      onSelect={(v) => {
                                        setAddForUserId(user.id);
                                        setAddLegDistrict(v);
                                      }}
                                      ariaLabel="Legislative district"
                                    />
                                  </div>
                                )}
                                <Button
                                  size="sm"
                                  disabled={
                                    !addCity ||
                                    districtNeeded ||
                                    alreadyAssigned ||
                                    assignMutation.loading
                                  }
                                  aria-describedby={
                                    districtNeeded
                                      ? "add-jurisdiction-disabled-reason"
                                      : undefined
                                  }
                                  onClick={() => handleAddJurisdiction(user.id)}
                                >
                                  Add
                                </Button>
                              </div>
                              {districtNeeded && (
                                <p
                                  id="add-jurisdiction-disabled-reason"
                                  className="text-sm text-muted-foreground mt-2"
                                >
                                  {DISTRICT_NEEDED_MESSAGE}
                                </p>
                              )}
                              {alreadyAssigned && (
                                <p className="text-sm text-amber-600 mt-2">
                                  This jurisdiction is already assigned.
                                </p>
                              )}
                              {showSavedNote && (
                                <SavedNote
                                  saved={
                                    // Not under another Leader, nor once the area is removed.
                                    user.jurisdictions.some(
                                      (j) => j.id === lastSaved?.id,
                                    )
                                      ? lastSaved
                                      : null
                                  }
                                />
                              )}
                            </div>
                          </CardContent>
                        </Card>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <Dialog
        open={removeConfirm !== null}
        onOpenChange={(open) => !open && setRemoveConfirm(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove jurisdiction?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will remove the jurisdiction assignment. The user will no longer
            have access to committees in this area for the current term.
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRemoveConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleRemoveConfirm}
              disabled={deleteMutation.loading}
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {revoking && (
        <RevokeAccessDialog
          user={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={() => {
            for (const { id } of revoking.jurisdictions) onRemoved?.(id);
            setUsers((prev) =>
              prev.map((u) =>
                u.id === revoking.id
                  ? {
                      ...u,
                      privilegeLevel: PrivilegeLevel.ReadAccess,
                      hasAccess: false,
                      jurisdictions: [],
                    }
                  : u,
              ),
            );
            onChanged?.();
          }}
          onReviewInvites={() => {
            setRevoking(null);
            onReviewInvites?.();
          }}
        />
      )}
    </div>
  );
}
