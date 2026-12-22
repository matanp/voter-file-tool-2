"use client";
/**
 * The add-member / replace-member flow (plan §8): four steps in one drawer
 * (five for a replacement).
 *
 * 1. Find candidate. 2. Review: identity, server hard stops and warnings,
 * seats (an Admin may override hard stops, with a reason, where the server
 * permits it). 3. Membership details. 4. Replace only: why the member being
 * replaced is leaving, an Exit Report paired with the candidate's Submission
 * (ticket 09); if they already have a pending report, the replacement pairs
 * with it, as it is or updated. 5. Confirm: explicit destination and the
 * role's primary action (**Add member** / **Submit candidate**). A replacement
 * shows the Exit Report instructions before it is sent.
 *
 * When the action names its `candidate` (opened from a voter's details), there is
 * no step 1: the flow starts at Review, and Cancel takes Back's place there.
 *
 * Eligibility is server-decided throughout: the preflight shows what the
 * server would say, and the mutation endpoint has the final word (its hard
 * stops come back into the confirm step, and the drawer stays open).
 *
 * A voter already submitted for this committee is marked **Already pending**
 * in step 1 and step 2. Submitting them again is blocked (the endpoint answers
 * 409); an Admin can still add them directly.
 *
 * An Appointed direct add may name the meeting that appointed the member
 * (step 3, `MeetingPicker`, optional: data fixes have none), and the Admin can
 * create that meeting inline. Petitioned members are seated by the primary,
 * so the picker is hidden and nothing is sent for them.
 *
 * Contact email and phone are checked at step 3 with the endpoints' own rules
 * (`memberContactErrors`). If the endpoint still rejects a step-3 field, the
 * flow goes back to step 3 with the message beside it. After any failed
 * submit, focus moves to the invalid field or the error alert, never out of
 * the drawer.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MembershipType } from "@prisma/client";

import {
  ActionDrawerBody,
  ActionDrawerFooter,
  ActionDrawerStepHeading,
} from "~/components/ui/action-drawer";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { RadioGroup, RadioOption } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { committeeLabel } from "~/lib/committees/committeeRef";
import { formatInstantDateForDisplay } from "~/lib/dateUtils";
import {
  memberContactErrors,
  type CommitteeDetailResponse,
} from "~/lib/validations/committee";
import ContactInfoLabel from "../../ContactInfoLabel";
import EligibilitySnapshotPanel from "../../EligibilitySnapshotPanel";
import {
  exitReportProblems,
  prefetchExitInstructions,
  submitCandidate,
  type CandidateAction,
  type CandidateRecord,
  type CandidateSubmissionMode,
  type SubmissionBodyField,
  type ExitReportInput,
  type ReplacementExit,
} from "../adapters";
import {
  CandidateSearchStep,
  EMPTY_CANDIDATE_SEARCH,
  candidateAddress,
  type CandidateSearchState,
} from "./CandidateSearchStep";
import {
  OutcomeAlert,
  occupantLabel,
  useActionSubmit,
  useFieldErrors,
} from "./drawerParts";
import { personName } from "~/lib/personName";
import { useCandidateEligibility } from "./useCandidateEligibility";
import { MeetingPicker } from "../meetings/MeetingPicker";
import { useMeetingOptions } from "../meetings/useMeetingOptions";
import { outcomeOf, track } from "~/lib/analytics";
import {
  EMPTY_EXIT_REPORT,
  ExitInstructionsDialog,
  ExitReportFields,
} from "./ExitReportForms";

type Step = "find" | "review" | "details" | "exit" | "confirm";
const STEP_TITLES: Record<Step, string> = {
  find: "Find candidate",
  review: "Review candidate",
  details: "Membership details",
  exit: "Why they're leaving",
  confirm: "Confirm",
};

const EXIT_KIND_LABELS = {
  RESIGNATION: "Resigned",
  REMOVAL: "Should be removed",
} as const;

const OVERRIDE_REASON_MAX = 500;
const NOTES_MAX = 1000;

type Details = {
  membershipType: MembershipType;
  /** Admin add, Appointed only; `""` for no meeting. */
  meetingRecordId: string;
  email: string;
  phone: string;
  notes: string;
  overrideReason: string;
};

/** The step-3 fields that can carry an error, in the order they appear. */
type DetailField = "meetingRecordId" | "email" | "phone" | "notes" | "overrideReason";
const DETAIL_FIELDS: readonly DetailField[] = [
  "meetingRecordId",
  "email",
  "phone",
  "notes",
  "overrideReason",
];

/** The endpoints' body field for each step-3 field (`adapters.ts`). */
const SERVER_FIELD: Record<DetailField, SubmissionBodyField> = {
  meetingRecordId: "meetingRecordId",
  email: "email",
  phone: "phone",
  notes: "requestNotes",
  overrideReason: "overrideReason",
};

/** The server's field errors that belong to step-3 fields. */
function detailFieldErrors(
  serverErrors: Partial<Record<string, string>> | undefined,
): Partial<Record<DetailField, string>> {
  const errors: Partial<Record<DetailField, string>> = {};
  for (const field of DETAIL_FIELDS) {
    const message = serverErrors?.[SERVER_FIELD[field]];
    if (message) errors[field] = message;
  }
  return errors;
}

const EMPTY_DETAILS: Details = {
  membershipType: "APPOINTED",
  meetingRecordId: "",
  email: "",
  phone: "",
  notes: "",
  overrideReason: "",
};

export type AddMemberFlowProps = {
  action: CandidateAction;
  mode: CandidateSubmissionMode;
  detail: CommitteeDetailResponse;
  onCancel: () => void;
  /**
   * After a successful mutation; `message` is the success toast's text, and
   * `seatedMemberId` the voter an Admin add just put on the roster.
   */
  onSuccess: (message: string, seatedMemberId?: string) => void | Promise<void>;
};

export function AddMemberFlow({
  action,
  mode,
  detail,
  onCancel,
  onSuccess,
}: AddMemberFlowProps) {
  const id = useId();
  const fixedCandidate =
    action.kind === "add-member" ? (action.candidate ?? null) : null;
  const [step, setStep] = useState<Step>(fixedCandidate ? "review" : "find");
  const [moved, setMoved] = useState(false);
  const [search, setSearch] = useState<CandidateSearchState>(EMPTY_CANDIDATE_SEARCH);
  const [candidate, setCandidate] = useState<CandidateRecord | null>(fixedCandidate);
  const [override, setOverride] = useState(false);
  const [details, setDetails] = useState<Details>(EMPTY_DETAILS);
  const detailErrors = useFieldErrors(DETAIL_FIELDS);
  const isAdd = mode === "add";
  // Loaded when the step-3 picker first shows; kept across steps.
  const meetings = useMeetingOptions();
  const [creatingMeeting, setCreatingMeeting] = useState(false);
  /** Only an Appointed direct add is seated at a meeting. */
  const offersMeeting = isAdd && details.membershipType === "APPOINTED";
  /** The meeting the add will send; `""` sends none. */
  const sentMeetingId = offersMeeting ? details.meetingRecordId : "";
  // The submit button shows the selected candidate, so `candidate` is who was sent.
  const { submitting, failure, clearFailure, run } = useActionSubmit((message) =>
    onSuccess(message, isAdd ? candidate?.VRCNUM : undefined),
  );
  const openedAt = useRef(Date.now());
  const isReplace = action.kind === "replace-member";
  const steps: Step[] = isReplace
    ? ["find", "review", "details", "exit", "confirm"]
    : fixedCandidate
      ? ["review", "details", "confirm"]
      : ["find", "review", "details", "confirm"];
  // A pending report on the member being replaced: the replacement pairs with
  // it instead of filing a second one.
  const existingReport = isReplace
    ? (detail.pendingExitReports.find((r) => r.voterRecordId === action.memberId) ?? null)
    : null;
  const [exitInput, setExitInput] = useState<ExitReportInput>(EMPTY_EXIT_REPORT);
  const [updateExisting, setUpdateExisting] = useState(false);
  // A report filed before its details were required can't be accepted as it
  // stands, so the replacement must rewrite it.
  const mustUpdate = existingReport !== null && !existingReport.complete;
  const rewriting = updateExisting || mustUpdate;
  const [confirmingExit, setConfirmingExit] = useState(false);
  useEffect(() => {
    if (isReplace) prefetchExitInstructions();
  }, [isReplace]);
  const replacementExit: ReplacementExit | undefined = !isReplace
    ? undefined
    : existingReport === null
      ? { kind: "new", input: exitInput }
      : rewriting
        ? { kind: "update", reportedAt: existingReport.reportedAt, input: exitInput }
        : { kind: "keep", reportedAt: existingReport.reportedAt };
  const exitProblems =
    replacementExit === undefined || replacementExit.kind === "keep"
      ? []
      : exitReportProblems(exitInput);
  const setExitField = (patch: Partial<ExitReportInput>) =>
    setExitInput((prev) => ({ ...prev, ...patch }));

  const eligibility = useCandidateEligibility(
    action.committee,
    candidate?.VRCNUM ?? null,
    action.kind === "replace-member" ? action.memberId : null,
  );
  const existingMemberIds = useMemo(
    () =>
      new Set(
        detail.rows.flatMap((r) => (r.occupant ? [r.occupant.VRCNUM] : [])),
      ),
    [detail.rows],
  );
  // Pending submissions for this committee: VRCNUM -> when it was submitted.
  const pendingSubmittedAt = useMemo(
    () => new Map(detail.pending.map((p) => [p.voterRecordId, p.submittedAt])),
    [detail.pending],
  );
  const pendingCandidateIds = useMemo(
    () => new Set(pendingSubmittedAt.keys()),
    [pendingSubmittedAt],
  );
  // Server counts: occupied seats plus unassigned active members.
  const committeeFull =
    action.kind === "add-member" &&
    detail.rollup.filled + detail.rollup.unassignedCount >= detail.maxSeatsPerLted;
  const target =
    action.kind === "replace-member" ? occupantLabel(detail, action.memberId) : null;

  const primaryLabel = isAdd ? "Add member" : "Submit candidate";
  const hardStops =
    eligibility.status === "ready" ? eligibility.preflight.hardStops : [];
  const overriding = isAdd && override && hardStops.length > 0;

  const goToStep = (next: Step) => {
    setMoved(true);
    clearFailure();
    setStep(next);
  };
  const setDetail = (patch: Partial<Details>) => {
    setDetails((prev) => ({ ...prev, ...patch }));
    // Editing a field clears its message; Continue checks again.
    detailErrors.clear(DETAIL_FIELDS.filter((field) => field in patch));
  };

  const continueFromDetails = () => {
    if (!detailErrors.show(memberContactErrors(details))) {
      goToStep(isReplace ? "exit" : "confirm");
    }
  };

  const submit = async (selected: CandidateRecord) => {
    const submitFailure = await run(() =>
      submitCandidate(action, mode, {
        candidateId: selected.VRCNUM,
        ...(isAdd ? { membershipType: details.membershipType } : { notes: details.notes }),
        ...(sentMeetingId ? { meetingRecordId: sentMeetingId } : {}),
        email: details.email,
        phone: details.phone,
        ...(overriding ? { overrideReason: details.overrideReason } : {}),
        ...(replacementExit ? { replacementExit } : {}),
      }),
    );
    const outcome = outcomeOf(submitFailure);
    const msInFlow = Date.now() - openedAt.current;
    if (isAdd) {
      track("committee_member_added", {
        outcome,
        override_used: overriding,
        ms_in_flow: msInFlow,
      });
    } else {
      track("submission_created", {
        replacement: action.kind === "replace-member",
        outcome,
        ms_in_flow: msInFlow,
      });
    }
    if (!submitFailure) return;
    // A step-3 field the endpoint rejected goes back to step 3, beside its field.
    const errors =
      submitFailure.kind === "error" ? detailFieldErrors(submitFailure.fieldErrors) : {};
    if (detailErrors.show(errors)) goToStep("details");
    else detailErrors.focusAlert();
  };
  const { fieldProps, fieldError, inputId } = detailErrors;

  const heading = (
    <ActionDrawerStepHeading
      step={steps.indexOf(step) + 1}
      total={steps.length}
      title={STEP_TITLES[step]}
      focusOnMount={moved}
    />
  );
  const candidateName = candidate ? personName(candidate) || candidate.VRCNUM : "";

  let body: React.ReactNode;
  let footer: React.ReactNode;

  if (step === "find" || !candidate) {
    body = (
      <CandidateSearchStep
        committee={action.committee}
        requireAssemblyDistrictMatch={detail.requireAssemblyDistrictMatch}
        search={search}
        onSearchChange={setSearch}
        existingMemberIds={existingMemberIds}
        pendingCandidateIds={pendingCandidateIds}
        canSelectPending={isAdd}
        committeeFull={committeeFull}
        onSelect={(c) => {
          if (c.VRCNUM !== candidate?.VRCNUM) {
            setOverride(false);
            setDetail({ overrideReason: "" });
          }
          setCandidate(c);
          goToStep("review");
        }}
      />
    );
    footer = (
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    );
  } else if (step === "review") {
    const pendingSince = pendingSubmittedAt.get(candidate.VRCNUM);
    // Submitting a pending voter again would only be refused.
    const blockedAsPending = pendingSince !== undefined && !isAdd;
    // Step 1 stops at a member; a candidate chosen elsewhere may be one by now.
    const alreadyMember = existingMemberIds.has(candidate.VRCNUM);
    // So does a full committee, which no override gets past.
    const blockedAsFull = fixedCandidate !== null && committeeFull;
    const canContinue =
      !alreadyMember &&
      !blockedAsFull &&
      !blockedAsPending &&
      eligibility.status === "ready" &&
      (hardStops.length === 0 || overriding);
    body = (
      <div className="space-y-3">
        <div className="text-sm">
          <p className="font-medium">{candidateName}</p>
          <p className="text-slate-600">
            {[`ID ${candidate.VRCNUM}`, candidateAddress(candidate)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {alreadyMember && (
          <Alert variant="destructive">
            <AlertTitle>Already on this committee</AlertTitle>
            <AlertDescription>
              {candidateName} is already a member of this committee.
            </AlertDescription>
          </Alert>
        )}
        {pendingSince !== undefined && (
          <Alert variant={isAdd ? "warning" : "destructive"}>
            <AlertTitle>Already pending</AlertTitle>
            <AlertDescription>
              {candidateName} was submitted for this committee on{" "}
              {formatInstantDateForDisplay(pendingSince)}.{" "}
              {isAdd
                ? "Adding them here makes them a member and takes the submission off the Pending tab."
                : "An Admin has not reviewed it yet, so it can't be submitted again."}
            </AlertDescription>
          </Alert>
        )}
        <EligibilitySnapshotPanel
          preflight={eligibility.status === "ready" ? eligibility.preflight : null}
          loading={eligibility.status === "loading"}
          error={eligibility.status === "error" ? eligibility.error : null}
          isReplacement={isReplace}
        />
        {eligibility.status === "error" && (
          <Button type="button" variant="outline" size="sm" onClick={eligibility.retry}>
            Retry eligibility check
          </Button>
        )}
        {isAdd && !blockedAsFull && hardStops.length > 0 && (
          <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
            <Checkbox
              id={`${id}-override`}
              checked={override}
              onCheckedChange={(v) => setOverride(v === true)}
            />
            <Label htmlFor={`${id}-override`} className="leading-snug">
              Override these hard stops (Admin). You&apos;ll give a reason, which is
              recorded in the audit log. Some hard stops can&apos;t be overridden;
              the server decides.
            </Label>
          </div>
        )}
      </div>
    );
    footer = (
      <>
        <Button
          type="button"
          variant="outline"
          onClick={fixedCandidate ? onCancel : () => goToStep("find")}
        >
          {fixedCandidate ? "Cancel" : "Back"}
        </Button>
        <Button type="button" disabled={!canContinue} onClick={() => goToStep("details")}>
          Continue
        </Button>
      </>
    );
  } else if (step === "details") {
    const canContinue =
      (!overriding || details.overrideReason.trim() !== "") && !creatingMeeting;
    body = (
      <div className="space-y-4">
        {isAdd && (
          <div className="grid gap-2">
            <Label id={`${id}-membership-type`}>Membership type</Label>
            <RadioGroup
              aria-labelledby={`${id}-membership-type`}
              value={details.membershipType}
              onValueChange={(membershipType) =>
                setDetail({ membershipType: membershipType as MembershipType })
              }
            >
              {(
                [
                  ["APPOINTED", "Appointed"],
                  ["PETITIONED", "Petitioned"],
                ] as const
              ).map(([value, label]) => (
                <RadioOption
                  key={value}
                  id={`${id}-membership-type-${value}`}
                  value={value}
                  label={label}
                />
              ))}
            </RadioGroup>
          </div>
        )}
        {offersMeeting && (
          <MeetingPicker
            meetings={meetings}
            value={details.meetingRecordId}
            onChange={(id) => setDetail({ meetingRecordId: id })}
            label="Meeting (optional)"
            emptyLabel="No meeting"
            description="The meeting that appointed this member. Leave it as No meeting for a data fix or correction with no meeting behind it."
            onCreatingChange={setCreatingMeeting}
            selectProps={fieldProps("meetingRecordId")}
            error={fieldError("meetingRecordId")}
          />
        )}
        <div className="grid gap-2">
          <ContactInfoLabel memberName={candidateName} />
          <Input
            {...fieldProps("email")}
            type="email"
            placeholder="Email"
            value={details.email}
            onChange={(e) => setDetail({ email: e.target.value })}
            aria-label="Member contact email"
          />
          {fieldError("email")}
          <Input
            {...fieldProps("phone")}
            type="tel"
            placeholder="Phone"
            value={details.phone}
            onChange={(e) => setDetail({ phone: e.target.value })}
            aria-label="Member contact phone"
          />
          {fieldError("phone")}
        </div>
        {!isAdd && (
          <div className="grid gap-1">
            <Label htmlFor={inputId("notes")}>Notes for the reviewer</Label>
            <Textarea
              {...fieldProps("notes")}
              rows={3}
              maxLength={NOTES_MAX}
              value={details.notes}
              onChange={(e) => setDetail({ notes: e.target.value })}
            />
            {fieldError("notes")}
          </div>
        )}
        {overriding && (
          <div className="grid gap-1">
            <Label htmlFor={inputId("overrideReason")}>Override reason (required)</Label>
            <Textarea
              {...fieldProps("overrideReason")}
              rows={3}
              maxLength={OVERRIDE_REASON_MAX}
              value={details.overrideReason}
              onChange={(e) => setDetail({ overrideReason: e.target.value })}
            />
            {fieldError("overrideReason")}
          </div>
        )}
        {creatingMeeting && (
          <p id={`${id}-creating-meeting`} className="text-sm text-slate-600">
            Create the meeting or cancel it to continue.
          </p>
        )}
      </div>
    );
    footer = (
      <>
        <Button type="button" variant="outline" onClick={() => goToStep("review")}>
          Back
        </Button>
        <Button
          type="button"
          disabled={!canContinue}
          aria-describedby={creatingMeeting ? `${id}-creating-meeting` : undefined}
          onClick={continueFromDetails}
        >
          Continue
        </Button>
      </>
    );
  } else if (step === "exit") {
    const pairedElsewhere = existingReport?.replacement ?? null;
    body = (
      <div className="space-y-4">
        {pairedElsewhere ? (
          <p role="alert" className="text-sm text-red-700">
            {target?.name ?? "This member"} is already being replaced by{" "}
            {personName(pairedElsewhere) || pairedElsewhere.voterRecordId}, who is
            waiting for Admin review. Only one replacement can be pending.
          </p>
        ) : existingReport ? (
          <>
            <p className="text-sm">
              {existingReport.isOwnReport ? "You" : "A Leader"} already reported{" "}
              {existingReport.kind === "RESIGNATION" ? "the resignation" : "the removal"} of{" "}
              <span className="font-medium">{target?.name}</span> on{" "}
              {formatInstantDateForDisplay(existingReport.reportedAt)}. The replacement
              uses that report; it isn&apos;t filed twice.
            </p>
            {mustUpdate ? (
              <p className="text-sm">
                That report is missing details, so it can&apos;t be used as it is. Enter
                them here; they replace everything it says.
                {existingReport.letter &&
                  ` The attached letter (${existingReport.letter.fileName}) stays if it is still a resignation.`}
              </p>
            ) : (
              <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
                <Checkbox
                  id={`${id}-update-exit`}
                  checked={updateExisting}
                  onCheckedChange={(v) => setUpdateExisting(v === true)}
                />
                <Label htmlFor={`${id}-update-exit`} className="leading-snug">
                  Update the report. Everything it says is replaced by what you
                  enter here.
                  {existingReport.letter &&
                    ` The attached letter (${existingReport.letter.fileName}) stays if it is still a resignation.`}
                </Label>
              </div>
            )}
            {rewriting && <ExitReportFields value={exitInput} onChange={setExitField} />}
          </>
        ) : (
          <>
            <p className="text-sm">
              Why is <span className="font-medium">{target?.name}</span> leaving? An
              Admin reviews this with the candidate; until then they stay on the
              committee.
            </p>
            <ExitReportFields value={exitInput} onChange={setExitField} />
          </>
        )}
        {!pairedElsewhere && exitProblems.length > 0 && (
          <div className="text-sm text-slate-600">
            <p>To continue:</p>
            <ul className="list-inside list-disc">
              {exitProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
    footer = (
      <>
        <Button type="button" variant="outline" onClick={() => goToStep("details")}>
          Back
        </Button>
        <Button
          type="button"
          disabled={pairedElsewhere !== null || exitProblems.length > 0}
          onClick={() => goToStep("confirm")}
        >
          Continue
        </Button>
      </>
    );
  } else {
    const contact = [details.email.trim(), details.phone.trim()].filter(Boolean).join(" · ");
    type SummaryRow = [label: string, value: string];
    const rows: SummaryRow[] = [
      ["Committee", committeeLabel(action.committee)],
      target
        ? ["Replaces", target.label]
        : [
            "Seat",
            isAdd ? "Next open seat" : "Next open seat, if the submission is accepted",
          ],
      ["Candidate", `${candidateName} (${candidate.VRCNUM})`],
    ];
    if (isAdd) {
      rows.push([
        "Membership type",
        details.membershipType === "PETITIONED" ? "Petitioned" : "Appointed",
      ]);
      const meeting = meetings.meetings.find((m) => m.id === sentMeetingId);
      if (meeting) rows.push(["Meeting", meeting.label]);
    }
    if (contact) rows.push(["Contact", contact]);
    if (!isAdd && details.notes.trim()) rows.push(["Notes", details.notes.trim()]);
    if (overriding) rows.push(["Override reason", details.overrideReason.trim()]);
    if (replacementExit) {
      const kind =
        replacementExit.kind === "keep"
          ? existingReport?.kind
          : replacementExit.input.kind || undefined;
      rows.push([
        "Leaving",
        `${kind ? EXIT_KIND_LABELS[kind] : ""}${
          replacementExit.kind === "keep"
            ? " (as already reported)"
            : replacementExit.kind === "update"
              ? " (updates the earlier report)"
              : ""
        }`,
      ]);
    }
    body = (
      <div className="space-y-3">
        <ul aria-label="Summary" className="divide-y rounded-md border text-sm">
          {rows.map(([label, value]) => (
            <li key={label} className="grid grid-cols-[8rem_1fr] gap-2 px-3 py-2">
              <span className="text-slate-500">{label}</span>
              <span className="min-w-0 break-words">{value}</span>
            </li>
          ))}
        </ul>
        {!isAdd && (
          <p className="text-sm text-slate-600">
            This sends the candidate to an Admin for review. They are not on the
            committee until an Admin accepts the submission.
            {isReplace &&
              ` ${target?.name ?? "The member being replaced"} stays on the committee until then.`}
          </p>
        )}
        {failure && (
          <OutcomeAlert
            alertRef={detailErrors.alertRef}
            outcome={failure}
            ineligibleTitle={isAdd ? "Cannot add member" : "Submission blocked"}
          />
        )}
      </div>
    );
    footer = (
      <>
        <Button
          type="button"
          variant="outline"
          disabled={submitting}
          onClick={() => goToStep(isReplace ? "exit" : "details")}
        >
          Back
        </Button>
        <Button
          type="button"
          disabled={submitting}
          aria-busy={submitting || undefined}
          onClick={() =>
            isReplace ? setConfirmingExit(true) : void submit(candidate)
          }
        >
          {submitting ? (isAdd ? "Adding…" : "Submitting…") : primaryLabel}
        </Button>
      </>
    );
  }

  return (
    <>
      <ActionDrawerBody className="space-y-4">
        {target && (
          <p className="text-sm">
            Replacing <span className="font-medium">{target.label}</span>
          </p>
        )}
        {heading}
        {body}
      </ActionDrawerBody>
      <ActionDrawerFooter>{footer}</ActionDrawerFooter>
      {isReplace && (
        <ExitInstructionsDialog
          open={confirmingExit}
          onCancel={() => setConfirmingExit(false)}
          onContinue={() => {
            setConfirmingExit(false);
            if (candidate) void submit(candidate);
          }}
          continueLabel="I understand, submit replacement"
        />
      )}
    </>
  );
}
