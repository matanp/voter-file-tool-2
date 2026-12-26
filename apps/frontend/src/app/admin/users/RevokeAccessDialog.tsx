"use client";

import React, { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { useToast } from "~/components/ui/use-toast";
import { useApiMutation } from "~/hooks/useApiMutation";
import { readableErrorMessage } from "~/lib/apiError";
import { privilegeLabel } from "~/lib/invites/display";
import type { RevokeAccessResult } from "~/lib/privilegeGrant";
import type { UserWithJurisdictions } from "./page";

type RevokeAccessDialogProps = {
  user: UserWithJurisdictions;
  onClose: () => void;
  onRevoked: () => void;
  onReviewInvites: () => void;
};

/** Asks first, then lists any invites the person sent that still work. */
export function RevokeAccessDialog({
  user,
  onClose,
  onRevoked,
  onReviewInvites,
}: RevokeAccessDialogProps) {
  const { toast } = useToast();
  const [openInvites, setOpenInvites] = useState<
    RevokeAccessResult["openInvitesSent"]
  >([]);
  const person = user.name ?? user.email;

  const { mutate, loading } = useApiMutation<RevokeAccessResult, void>(
    `/api/admin/users/${user.id}/access`,
    "DELETE",
    {
      onSuccess: ({ openInvitesSent }) => {
        toast({ title: `Access revoked for ${person}`, variant: "success" });
        onRevoked();
        if (openInvitesSent.length === 0) onClose();
        else setOpenInvites(openInvitesSent);
      },
      onError: (error) => {
        toast({
          title: "Couldn't revoke access",
          description: readableErrorMessage(error),
          variant: "destructive",
        });
      },
    },
  );

  const revoked = openInvites.length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !loading && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {revoked ? `${person} sent open invites` : "Revoke access?"}
          </DialogTitle>
          <DialogDescription>
            {revoked
              ? "Their access is revoked, but these invites still work. Delete any that shouldn't."
              : `${person} (${user.email}) will be signed out everywhere and can't sign in again unless you invite them back. Any jurisdictions they have are removed, and unused invites sent to them stop working.`}
          </DialogDescription>
        </DialogHeader>
        {revoked && (
          <ul className="max-h-60 space-y-1 overflow-y-auto text-sm">
            {openInvites.map((invite) => (
              <li key={invite.id} className="break-words">
                {invite.email} ({privilegeLabel(invite.privilegeLevel)})
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            {revoked ? "Close" : "Cancel"}
          </Button>
          {revoked ? (
            <Button onClick={onReviewInvites}>Go to invites</Button>
          ) : (
            <Button
              variant="destructive"
              disabled={loading}
              // onError has shown the failure.
              onClick={() => void mutate().catch(() => undefined)}
            >
              {loading ? "Revoking…" : "Revoke access"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
