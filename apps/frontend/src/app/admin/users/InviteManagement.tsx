"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Badge } from "~/components/ui/badge";
import { StatusBadge } from "~/components/ui/status-badge";
import { type Invite } from "@prisma/client";
import { z } from "zod";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Calendar, User, Mail, MapPin, AlertCircle } from "lucide-react";
import { useToast } from "~/components/ui/use-toast";
import { DeleteButton } from "~/components/ui/DeleteButton";
import { CopyButton } from "~/components/ui/CopyButton";
import { formatInstantDateTime } from "~/lib/dateUtils";
import { useApiMutation, useApiDelete } from "~/hooks/useApiMutation";
import {
  privilegeLabel,
  jurisdictionLabel,
  type SerializedInviteJurisdiction,
} from "~/lib/invites/display";
import {
  emailResentToast,
  inviteCreatedToast,
  inviteEmailDisplay,
} from "~/lib/invites/emailDisplay";
import type { EmailState } from "~/lib/mailer/emailStates";
import type { JurisdictionMeta, TermOption } from "./page";
import { readableErrorMessage } from "~/lib/apiError";
import { areaName, coversArea, type AreaLink } from "./areaLink";
import type { SavedGrant } from "./AreaLinkPanel";
import { CommitteesAreaLink, SavedNote } from "./CommitteesAreaLink";
import {
  DISTRICT_NEEDED_MESSAGE,
  districtItems,
  parseDistrictChoice,
} from "./districtChoice";

// A jurisdiction captured for a Leader invite (no userId yet — applied on signup).
type PendingJurisdiction = {
  cityTown: string;
  legDistrict: number | null;
  termId: string;
  termLabel: string;
};

// Type for serialized Invite data (dates as strings)
type SerializedInvite = Omit<Invite, "expiresAt" | "createdAt" | "usedAt"> & {
  expiresAt: string;
  createdAt: string;
  usedAt: string | null;
  token: string;
  jurisdictions: SerializedInviteJurisdiction[];
  /** Null for an invite made before invites were emailed. */
  emailState: EmailState | null;
};

/** Longer than the server waits for the email provider. */
const EMAIL_REQUEST_TIMEOUT_MS = 30_000;

// Email validation only — the full payload (incl. jurisdictions) is validated server-side.
const emailSchema = z.object({
  email: z.string().email("Invalid email address"),
});

type InvitePrivilegeLevel = "Leader" | "Admin" | "RequestAccess" | "ReadAccess";

// Payload sent to POST /api/admin/invites. jurisdictions is required for Leader.
type CreateInviteData = {
  email: string;
  privilegeLevel: InvitePrivilegeLevel;
  customMessage?: string;
  expiresInDays?: number;
  jurisdictions?: Array<{
    cityTown: string;
    legDistrict?: number;
    termId: string;
  }>;
};

interface InvitesResponse {
  invites: SerializedInvite[];
  /** False when emails are off, or go only to certain addresses. */
  emailsEveryone: boolean;
}

interface InviteManagementProps {
  terms: TermOption[];
  jurisdictionMeta: JurisdictionMeta | null;
  activeTermId: string | null;
  prefillArea?: AreaLink | null;
  /** Makes the form a Leader invite for `prefillArea` and focuses it, then calls `onInviteStarted`. */
  startInvite?: boolean;
  onInviteStarted?: () => void;
  /** Puts the list first and limits it to this area's open Leader invites. */
  openInvitesFor?: AreaLink | null;
  /** Puts the list above the form. */
  listFirst?: boolean;
  /** Says beside the form what was just saved, for a page with no `SavedPanel`. */
  showSavedNote?: boolean;
  onSaved?: (grant: SavedGrant) => void;
  onRemoved?: (inviteId: string) => void;
}

const EMPTY_FORM = (): {
  email: string;
  privilegeLevel: InvitePrivilegeLevel;
  customMessage: string;
  expiresInDays: number;
  jurisdictions: PendingJurisdiction[];
} => ({
  email: "",
  privilegeLevel: "ReadAccess",
  customMessage: "",
  expiresInDays: 7,
  jurisdictions: [],
});

/** An area with no district matches every open Leader invite in its town. */
function isOpenLeaderInviteFor(
  invite: SerializedInvite,
  area: AreaLink,
  termId: string | null,
): boolean {
  return (
    invite.privilegeLevel === "Leader" &&
    !invite.usedAt &&
    new Date(invite.expiresAt) > new Date() &&
    coversArea(
      invite.jurisdictions.filter((j) => j.termId === termId),
      area,
    )
  );
}

function InviteEmailRow({
  state,
  open,
  resending,
  disabled,
  onResend,
}: {
  state: EmailState;
  /** The invite can still be used, so what to do about its email matters. */
  open: boolean;
  resending: boolean;
  disabled: boolean;
  onResend: () => void;
}) {
  const { label, tone, detail } = inviteEmailDisplay(state);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <StatusBadge tone={tone}>{label}</StatusBadge>
      {open && detail && (
        <span className="min-w-0 break-words text-muted-foreground">
          {detail}
        </span>
      )}
      {open && state.status === "FAILED" && (
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onResend}
        >
          {resending ? "Resending…" : "Resend"}
        </Button>
      )}
    </div>
  );
}

export function InviteManagement({
  terms,
  jurisdictionMeta,
  activeTermId,
  prefillArea = null,
  startInvite = false,
  onInviteStarted,
  openInvitesFor = null,
  listFirst = openInvitesFor !== null,
  showSavedNote = false,
  onSaved,
  onRemoved,
}: InviteManagementProps) {
  const { toast } = useToast();
  const [invites, setInvites] = useState<SerializedInvite[]>([]);
  const [emailsEveryone, setEmailsEveryone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [areaOnly, setAreaOnly] = useState(true);
  const [lastSaved, setLastSaved] = useState<SavedGrant | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  // Jurisdiction builder state (for Leader invites).
  // Scope is pinned to the active term — the city/LD options in jurisdictionMeta
  // are built from the active term's committee data, so allowing other terms here
  // would let an admin assign options that don't exist for that term. Per-term
  // assignment can be reintroduced once jurisdictionMeta is loaded per term.
  const builderTermId = activeTermId ?? "";
  const activeTermLabel =
    terms.find((t) => t.id === activeTermId)?.label ?? builderTermId;

  const formForArea = (area: AreaLink | null) => {
    const form = EMPTY_FORM();
    if (!area) return form;
    form.privilegeLevel = "Leader";
    if (area.legDistrict !== null) {
      form.jurisdictions = [
        {
          cityTown: area.cityTown,
          legDistrict: area.legDistrict,
          termId: builderTermId,
          termLabel: activeTermLabel,
        },
      ];
    }
    return form;
  };
  // An area with no district waits in the builder, where one has to be picked.
  const builderCityForArea = (area: AreaLink | null) =>
    area?.legDistrict === null ? area.cityTown : "";

  const [formData, setFormData] = useState(() => formForArea(prefillArea));
  const [builderCity, setBuilderCity] = useState<string>(
    builderCityForArea(prefillArea),
  );
  const [builderLeg, setBuilderLeg] = useState<string>("");
  /** The Admin set this draft's role, by the panel's button or by changing the select; the link alone doesn't count. */
  const [roleChosen, setRoleChosen] = useState(false);
  // An undo can free the link's area. Put it back only in an untouched form: Read Access is
  // the default role, so a draft that shows it may be meant for someone who isn't a Leader.
  const [lastPrefillArea, setLastPrefillArea] = useState(prefillArea);
  if (prefillArea !== lastPrefillArea) {
    setLastPrefillArea(prefillArea);
    const untouched =
      !formData.email &&
      !formData.customMessage &&
      !roleChosen &&
      formData.expiresInDays === EMPTY_FORM().expiresInDays &&
      formData.privilegeLevel === EMPTY_FORM().privilegeLevel;
    if (prefillArea && untouched) {
      const { privilegeLevel, jurisdictions } = formForArea(prefillArea);
      setFormData((prev) => ({ ...prev, privilegeLevel, jurisdictions }));
      setBuilderCity(builderCityForArea(prefillArea));
    }
    // The area can be given out while this form offers it. A draft holding just that area loses it but
    // keeps its role; one with other areas too is left alone; an untouched form goes back to blank.
    if (!prefillArea && lastPrefillArea) {
      const { jurisdictions: filledIn } = formForArea(lastPrefillArea);
      const holdsOnlyArea =
        formData.jurisdictions.length === filledIn.length &&
        filledIn.every(({ cityTown, legDistrict }) =>
          formData.jurisdictions.some(
            (j) => j.cityTown === cityTown && j.legDistrict === legDistrict,
          ),
        );
      const builderUntouched =
        builderCity === builderCityForArea(lastPrefillArea) &&
        builderLeg === "";
      if (holdsOnlyArea) {
        const blank =
          formData.privilegeLevel === "Leader" &&
          !roleChosen &&
          builderUntouched &&
          !formData.email &&
          !formData.customMessage &&
          formData.expiresInDays === EMPTY_FORM().expiresInDays;
        setFormData((prev) => ({
          ...prev,
          privilegeLevel: blank
            ? EMPTY_FORM().privilegeLevel
            : prev.privilegeLevel,
          jurisdictions: [],
        }));
        if (builderUntouched) setBuilderCity("");
      }
    }
  }
  // Forces the comboboxes to remount (clearing their internal state) after an add.
  const [builderKey, setBuilderKey] = useState(0);

  const emailRef = useRef<HTMLInputElement>(null);
  const focusEmail = () => {
    emailRef.current?.focus({ preventScroll: true });
    emailRef.current?.scrollIntoView({ block: "center" });
  };
  /** Set while a jump to the email field has to be repeated; what had focus at the time. */
  const focusedAtJump = useRef<Element | null>(null);
  const startLeaderInvite = () => {
    const { jurisdictions } = formForArea(prefillArea);
    setFormData((prev) => ({
      ...prev,
      privilegeLevel: "Leader",
      jurisdictions:
        prefillArea && !coversArea(prev.jurisdictions, prefillArea)
          ? [...prev.jurisdictions, ...jurisdictions]
          : prev.jurisdictions,
    }));
    const city = builderCityForArea(prefillArea);
    if (
      prefillArea &&
      city &&
      city !== builderCity &&
      !coversArea(formData.jurisdictions, prefillArea)
    ) {
      setBuilderCity(city);
      setBuilderLeg("");
    }
    setRoleChosen(true);
    focusEmail();
    // The list above the form pushes it down when it loads, and a disabled field can't take focus.
    if (saving || (loading && openInvitesFor)) {
      focusedAtJump.current = document.activeElement;
    }
    onInviteStarted?.();
  };
  const startLeaderInviteRef = useRef(startLeaderInvite);
  startLeaderInviteRef.current = startLeaderInvite;
  useEffect(() => {
    if (startInvite) startLeaderInviteRef.current();
  }, [startInvite]);

  const hasActiveTerm = activeTermId != null;
  const hasCommitteeData =
    jurisdictionMeta != null && jurisdictionMeta.cityTowns.length > 0;
  const canInviteLeader = hasActiveTerm && hasCommitteeData;

  const resetForm = (area: AreaLink | null) => {
    setFormData(formForArea(area));
    setRoleChosen(false);
    setBuilderCity(builderCityForArea(area));
    setBuilderLeg("");
    setBuilderKey((k) => k + 1);
  };

  // API mutation hooks
  const createInviteMutation = useApiMutation<
    { invite: { id: string }; emailState: EmailState },
    CreateInviteData
  >("/api/admin/invites", "POST", {
    timeout: EMAIL_REQUEST_TIMEOUT_MS,
    onSuccess: (data, payload) => {
      toast({
        ...inviteCreatedToast(data.emailState.status),
        variant: data.emailState.status === "SENT" ? "success" : "default",
      });
      const jurisdictions = (payload?.jurisdictions ?? []).map((j) => ({
        cityTown: j.cityTown,
        legDistrict: j.legDistrict ?? null,
      }));
      // An invite for another role or area leaves the link's area still to be given out.
      resetForm(
        prefillArea && !coversArea(jurisdictions, prefillArea)
          ? prefillArea
          : null,
      );
      const grant: SavedGrant | null =
        payload && jurisdictions.length > 0
          ? {
              id: data.invite.id,
              recipient: payload.email,
              kind: "invited",
              jurisdictions,
            }
          : null;
      // An invite with no area clears the note, which would otherwise name an earlier person.
      setLastSaved(grant);
      if (grant) onSaved?.(grant);
      void fetchInvites(); // Refresh the list
    },
    onError: (error) => {
      toast({
        title: "Couldn't create the invite",
        description: readableErrorMessage(error),
        variant: "destructive",
      });
    },
  });

  // A finished save resets the form, which would lose anything entered meanwhile.
  const saving = createInviteMutation.loading;
  useEffect(() => {
    if (saving || loading || !focusedAtJump.current) return;
    // Leave the Admin where they are if they have moved on since.
    if (document.activeElement === focusedAtJump.current) focusEmail();
    focusedAtJump.current = null;
  }, [saving, loading]);

  const [resendingId, setResendingId] = useState<string | null>(null);
  const resendMutation = useApiMutation<{ emailState: EmailState }>(
    "/api/admin/invites",
    "POST",
    {
      timeout: EMAIL_REQUEST_TIMEOUT_MS,
      onSuccess: ({ emailState }) => {
        toast(emailResentToast(emailState));
      },
      onError: (error) => {
        toast({
          title: "Couldn't resend the email",
          description: readableErrorMessage(error),
          variant: "destructive",
        });
      },
    },
  );
  const resendEmail = async (inviteId: string) => {
    setResendingId(inviteId);
    try {
      await resendMutation.mutate(
        undefined,
        `/api/admin/invites/${inviteId}/resend`,
      );
    } catch {
      // onError has shown it.
    } finally {
      setResendingId(null);
      // After a refusal too: it means the list is out of date.
      void fetchInvites();
    }
  };

  const deleteInviteMutation = useApiDelete<{ success: boolean }>(
    "/api/admin/invites",
    {
      onSuccess: () => {
        toast({
          title: "Invite deleted",
          variant: "success",
        });
        void fetchInvites(); // Refresh the list
      },
      onError: (error) => {
        toast({
          title: "Couldn't delete the invite",
          description: readableErrorMessage(error),
          variant: "destructive",
        });
      },
    },
  );

  const validateEmail = (email: string) => {
    if (!email) {
      setEmailError(null);
      return true;
    }

    try {
      emailSchema.parse({ email });
      setEmailError(null);
      return true;
    } catch (error) {
      if (error instanceof z.ZodError) {
        const fieldError = error.issues.find((err) => err.path[0] === "email");
        if (fieldError) {
          setEmailError(fieldError.message);
        }
      }
      return false;
    }
  };

  const handleEmailChange = (email: string) => {
    setFormData((prev) => ({ ...prev, email }));
    validateEmail(email);
  };

  const fetchInvites = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/invites");
      if (response.ok) {
        const data = (await response.json()) as unknown as InvitesResponse;
        setInvites(data.invites);
        setEmailsEveryone(data.emailsEveryone);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
        toast({
          title: "Couldn't load invites",
          description: "Please try again.",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error("Error fetching invites:", error);
      setLoadFailed(true);
      toast({
        title: "Couldn't load invites",
        description: "Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void fetchInvites();
  }, [fetchInvites]);

  const isLeaderInvite = formData.privilegeLevel === "Leader";

  const builderLegValue = parseDistrictChoice(builderLeg);
  const districtNeeded = !!builderCity && builderLegValue === undefined;
  const builderDuplicate =
    !!builderCity &&
    formData.jurisdictions.some(
      (j) =>
        j.termId === builderTermId &&
        j.cityTown === builderCity &&
        j.legDistrict === builderLegValue,
    );

  const addJurisdiction = () => {
    if (!builderCity || !builderTermId) return;
    if (builderLegValue === undefined) return;
    if (builderDuplicate) return;
    const term = terms.find((t) => t.id === builderTermId);
    setFormData((prev) => ({
      ...prev,
      jurisdictions: [
        ...prev.jurisdictions,
        {
          cityTown: builderCity,
          legDistrict: builderLegValue,
          termId: builderTermId,
          termLabel: term?.label ?? builderTermId,
        },
      ],
    }));
    setBuilderCity("");
    setBuilderLeg("");
    setBuilderKey((k) => k + 1);
  };

  const removeJurisdiction = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      jurisdictions: prev.jurisdictions.filter((_, i) => i !== index),
    }));
  };

  const createInvite = async () => {
    if (!formData.email || !formData.privilegeLevel) {
      toast({
        title: "Couldn't create the invite",
        description: "Email and privilege level are required",
        variant: "destructive",
      });
      return;
    }

    if (!validateEmail(formData.email)) {
      toast({
        title: "Couldn't create the invite",
        description: "Please enter a valid email address",
        variant: "destructive",
      });
      return;
    }

    if (isLeaderInvite && formData.jurisdictions.length === 0) {
      toast({
        title: "Couldn't create the invite",
        description: "Add at least one jurisdiction for a Leader invite",
        variant: "destructive",
      });
      return;
    }

    await createInviteMutation.mutate({
      email: formData.email.trim(),
      privilegeLevel: formData.privilegeLevel,
      customMessage: formData.customMessage,
      expiresInDays: formData.expiresInDays,
      jurisdictions: isLeaderInvite
        ? formData.jurisdictions.map((j) => ({
            cityTown: j.cityTown,
            legDistrict: j.legDistrict ?? undefined,
            termId: j.termId,
          }))
        : undefined,
    });
  };

  const copyInviteUrl = async (invite: SerializedInvite) => {
    const baseUrl = window.location.origin;
    const inviteUrl = `${baseUrl}/auth/invite/${invite.token}`;
    await navigator.clipboard.writeText(inviteUrl);
    toast({
      title: "Invite link copied",
      description: "Invite URL copied to clipboard",
      variant: "success",
    });
  };

  const deleteInvite = async (inviteId: string, email: string) => {
    if (
      !confirm(
        `Are you sure you want to delete the invite for ${email}? This action cannot be undone.`,
      )
    ) {
      return;
    }

    await deleteInviteMutation.mutate(
      undefined, // No payload needed since ID is in URL
      `/api/admin/invites?id=${inviteId}`,
    );
    setLastSaved((saved) => (saved?.id === inviteId ? null : saved));
    onRemoved?.(inviteId);
  };

  const cityItems = (jurisdictionMeta?.cityTowns ?? []).map((c) => ({
    value: c,
    label: c,
  }));

  const leaderDisabledForCreate =
    isLeaderInvite && (!canInviteLeader || formData.jurisdictions.length === 0);

  // First blocking reason for the Create button, shown beside it so a disabled
  // button always says why. null means the button is enabled (or merely busy).
  const createDisabledReason = ((): string | null => {
    if (!formData.email.trim()) {
      return "Enter an email address to create an invite.";
    }
    if (emailError) {
      return "Fix the email address above to create an invite.";
    }
    if (!leaderDisabledForCreate) {
      return null;
    }
    if (!hasActiveTerm) {
      return "Leader invites require an active committee term. Activate one in Admin → Terms.";
    }
    if (!hasCommitteeData) {
      return `The active term (${activeTermLabel}) has no committee cities or districts loaded, so there are no jurisdictions to assign.`;
    }
    return "Add at least one jurisdiction above for this Leader invite.";
  })();

  const openInvitesLabel = openInvitesFor && areaName(openInvitesFor);
  const shownInvites =
    openInvitesFor && areaOnly
      ? invites.filter((invite) =>
          isOpenLeaderInviteFor(invite, openInvitesFor, activeTermId),
        )
      : invites;

  const inviteList = (
    <Card>
      <CardHeader>
        <CardTitle>
          {loading || loadFailed ? "Invites" : `Invites (${shownInvites.length})`}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {emailsEveryone
            ? "Each new invite is emailed to the invitee. You can also copy its link and send it yourself, or they can sign in directly with a matching email address."
            : "Copy an invite's link and send it to the invitee, or they can sign in directly with a matching email address."}
        </p>
        {openInvitesFor && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              {areaOnly
                ? `Showing open Leader invites that cover ${openInvitesLabel}.`
                : "Showing all invites."}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAreaOnly((only) => !only)}
            >
              {areaOnly
                ? "Show all invites"
                : `Show only ${openInvitesLabel}`}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : loadFailed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Couldn&apos;t load invites.</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void fetchInvites()}
            >
              Try again
            </Button>
          </div>
        ) : shownInvites.length === 0 ? (
          <p className="text-muted-foreground">
            {openInvitesFor && areaOnly
              ? `No open Leader invites cover ${openInvitesLabel}. An invite leaves this list once it is used, expires or is deleted.`
              : "No invites found"}
          </p>
        ) : (
          <div className="space-y-4">
            {shownInvites.map((invite) => (
              <div
                key={invite.id}
                className="border rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Mail className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium">{invite.email}</span>
                    <StatusBadge tone="neutral">
                      {privilegeLabel(invite.privilegeLevel)}
                    </StatusBadge>
                    {invite.usedAt ? (
                      <Badge variant="secondary" hoverable={false}>
                        Used
                      </Badge>
                    ) : new Date(invite.expiresAt) < new Date() ? (
                      <Badge variant="destructive" hoverable={false}>
                        Expired
                      </Badge>
                    ) : (
                      <Badge variant="outline" hoverable={false}>
                        Active
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center space-x-2">
                    <CopyButton
                      onClick={() => copyInviteUrl(invite)}
                      title="Copy invite URL"
                    />
                    <DeleteButton
                      disabled={deleteInviteMutation.loading}
                      onClick={() => deleteInvite(invite.id, invite.email)}
                      title="Delete invite"
                    />
                  </div>
                </div>

                {invite.emailState && (
                  <InviteEmailRow
                    state={invite.emailState}
                    open={
                      !invite.usedAt && new Date(invite.expiresAt) > new Date()
                    }
                    resending={resendingId === invite.id}
                    disabled={resendMutation.loading}
                    onResend={() => void resendEmail(invite.id)}
                  />
                )}

                {invite.jurisdictions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <MapPin className="h-4 w-4 text-muted-foreground" />
                    {invite.jurisdictions.map((j) => (
                      <Badge key={j.id} variant="outline" hoverable={false}>
                        {/* One child: the badge is a flex row, which drops the space after a link. */}
                        <span>
                          {j.termId === activeTermId ? (
                            <CommitteesAreaLink
                              cityTown={j.cityTown}
                              legDistrict={j.legDistrict}
                            />
                          ) : (
                            jurisdictionLabel(j.cityTown, j.legDistrict)
                          )}{" "}
                          — {j.term.label}
                        </span>
                      </Badge>
                    ))}
                  </div>
                )}

                {invite.customMessage && (
                  <div className="text-sm text-muted-foreground">
                    <strong>Message for user:</strong> {invite.customMessage}
                  </div>
                )}

                <div className="flex items-center space-x-4 text-sm text-muted-foreground">
                  <div className="flex items-center space-x-1">
                    <Calendar className="h-4 w-4" />
                    <span>
                      {invite.usedAt
                        ? `Used: ${formatInstantDateTime(invite.usedAt)}`
                        : `Expires: ${formatInstantDateTime(invite.expiresAt)}`}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1">
                    <User className="h-4 w-4" />
                    <span>
                      Created:{" "}
                      {formatInstantDateTime(invite.createdAt)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      {listFirst && inviteList}

      {/* Create Invite Form */}
      <Card>
        <CardHeader>
          <CardTitle>Create New Invite</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email Address</Label>
              <Input
                ref={emailRef}
                id="email"
                disabled={saving}
                type="email"
                placeholder="user@example.com"
                value={formData.email}
                onChange={(e) => handleEmailChange(e.target.value)}
                className={
                  emailError ? "border-red-500 focus:border-red-500" : ""
                }
              />
              {emailError && (
                <p className="text-sm text-red-500">{emailError}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="privilegeLevel">Privilege Level</Label>
              <Select
                disabled={saving}
                value={formData.privilegeLevel}
                onValueChange={(value: InvitePrivilegeLevel) => {
                  setRoleChosen(true);
                  setFormData((prev) => ({ ...prev, privilegeLevel: value }));
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ReadAccess">Read Access</SelectItem>
                  <SelectItem value="RequestAccess">Request Access</SelectItem>
                  {/* Deliberately selectable even when canInviteLeader is false:
                      the jurisdiction panel below explains what's missing, and
                      that explanation is unreachable if the option is disabled. */}
                  <SelectItem value="Leader">Leader</SelectItem>
                  <SelectItem value="Admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* SRS 3.1 — Jurisdiction scope for Leader invites */}
          {isLeaderInvite && (
            <div className="space-y-3 rounded-md border p-4">
              <div>
                <Label>Jurisdiction scope</Label>
                <p className="text-sm text-muted-foreground">
                  Leaders only see committees in their assigned areas. Add at
                  least one — these are applied automatically the first time the
                  invitee signs in.
                </p>
              </div>

              {!canInviteLeader ? (
                <Alert variant="warning">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>
                    {!hasActiveTerm
                      ? "Active term required"
                      : "Committee data required"}
                  </AlertTitle>
                  <AlertDescription>
                    {!hasActiveTerm ? (
                      <>
                        Leader invites require an active committee term.{" "}
                        <Link
                          href="/admin/terms"
                          className="font-medium underline underline-offset-4"
                        >
                          Activate a term in Admin → Terms
                        </Link>
                        .
                      </>
                    ) : (
                      <>
                        The active term is set, but no committee cities or
                        districts are loaded yet.{" "}
                        <Link
                          href="/admin/terms"
                          className="font-medium underline underline-offset-4"
                        >
                          Create missing committees in Admin → Terms
                        </Link>
                        .
                      </>
                    )}
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Scope applies to the active term:{" "}
                    <span className="font-medium text-foreground">
                      {activeTermLabel}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-4 items-end">
                    <div className="w-full space-y-1 sm:w-72">
                      <Label>City/Town</Label>
                      <ComboboxDropdown
                        key={`city-${builderKey}`}
                        disabled={saving}
                        items={cityItems}
                        initialValue={builderCity}
                        displayLabel="Select city"
                        onSelect={(v) => {
                          setBuilderCity(v);
                          setBuilderLeg("");
                        }}
                        clearLabel="Clear city or town"
                        ariaLabel="City or town"
                      />
                    </div>
                    {builderCity && (
                      <div className="w-full space-y-1 sm:w-72">
                        <Label>Leg district</Label>
                        <ComboboxDropdown
                          key={`leg-${builderKey}`}
                          disabled={saving}
                          items={districtItems(
                            jurisdictionMeta?.legDistrictsByCity[builderCity] ??
                              [],
                          )}
                          initialValue={builderLeg}
                          displayLabel="Select district"
                          onSelect={(v) => setBuilderLeg(v)}
                          ariaLabel="Legislative district"
                        />
                      </div>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        saving ||
                        !builderCity ||
                        districtNeeded ||
                        builderDuplicate
                      }
                      aria-describedby={
                        districtNeeded
                          ? "invite-jurisdiction-disabled-reason"
                          : undefined
                      }
                      onClick={addJurisdiction}
                    >
                      Add
                    </Button>
                  </div>

                  {districtNeeded && (
                    <p
                      id="invite-jurisdiction-disabled-reason"
                      className="text-sm text-muted-foreground"
                    >
                      {DISTRICT_NEEDED_MESSAGE}
                    </p>
                  )}

                  {builderDuplicate && (
                    <p className="text-sm text-amber-600">
                      This jurisdiction is already added.
                    </p>
                  )}

                  {formData.jurisdictions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No jurisdictions added yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {formData.jurisdictions.map((j, index) => (
                        <div
                          key={`${j.termId}-${j.cityTown}-${j.legDistrict ?? "all"}`}
                          className="flex items-center justify-between py-2 border-b last:border-0"
                        >
                          <span className="text-sm">
                            {jurisdictionLabel(j.cityTown, j.legDistrict)}
                            <span className="text-muted-foreground">
                              {" "}
                              — {j.termLabel}
                            </span>
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={saving}
                            onClick={() => removeJurisdiction(index)}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="customMessage">Custom Message (Optional)</Label>
            <Textarea
              id="customMessage"
              disabled={saving}
              placeholder="Welcome message for the new user..."
              value={formData.customMessage}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  customMessage: e.target.value,
                }))
              }
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="expiresInDays">Expires In (Days)</Label>
            <Select
              disabled={saving}
              value={formData.expiresInDays?.toString()}
              onValueChange={(value) =>
                setFormData((prev) => ({
                  ...prev,
                  expiresInDays: parseInt(value),
                }))
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="Select expiration period" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 day</SelectItem>
                <SelectItem value="3">3 days</SelectItem>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="15">15 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Button
              onClick={createInvite}
              disabled={
                saving ||
                !!emailError ||
                !formData.email.trim() ||
                leaderDisabledForCreate
              }
              aria-describedby={
                createDisabledReason
                  ? "create-invite-disabled-reason"
                  : undefined
              }
            >
              {saving ? "Creating..." : "Create Invite"}
            </Button>
            {createDisabledReason && (
              <p
                id="create-invite-disabled-reason"
                className="text-sm text-muted-foreground"
              >
                {createDisabledReason}
              </p>
            )}
            {showSavedNote && <SavedNote saved={lastSaved} />}
          </div>
        </CardContent>
      </Card>

      {!listFirst && inviteList}
    </div>
  );
}
