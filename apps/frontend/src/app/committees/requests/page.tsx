import React from "react";

import prisma from "~/lib/prisma";
import { hasPrivilegeFor } from "~/lib/utils";
import {
  type CommitteeList,
  MembershipStatus,
  type Prisma,
  PrivilegeLevel,
  type VoterRecord,
} from "@prisma/client";
import { getServerSession } from "~/lib/serverSession";
import Link from "next/link";
import { Button } from "~/components/ui/button";
import { PageContainer } from "~/components/layout/PageContainer";
import { PageAccessDenied } from "~/components/ui/PageAccessDenied";
import { StatusPanel } from "~/components/ui/status-panel";
import { CalendarX, Inbox } from "lucide-react";
import { RequestRow } from "./RequestRow";
import { ExitReportList } from "./ExitReportList";
import { REQUESTS_HEADING_ID } from "./requestsHeading";
import { pendingSubmissionMetadataSchema } from "~/app/api/lib/committeeDetail";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import {
  PENDING_EXIT_REPORT_INCLUDE,
  pendingExitReportWhere,
  toPendingExitReport,
} from "~/app/api/lib/pendingExitReports";
import type { PendingExitReport } from "~/lib/validations/committee";
import { personName, VOTER_NAME_SELECT } from "~/lib/personName";

export const dynamic = "force-dynamic";

// Only the name: the row is a Client Component, so the full voter record
// (DOB, address, phone) would be sent to the browser.
const REQUEST_VOTER_SELECT = {
  firstName: true,
  middleInitial: true,
  lastName: true,
  suffixName: true,
} as const satisfies Prisma.VoterRecordSelect;
type RequestVoterFields = Pick<VoterRecord, keyof typeof REQUEST_VOTER_SELECT>;

// Passed to a Client Component, so it carries no CommitteeList (its
// `ltedWeight` is a Decimal, which cannot cross the boundary); the group has it.
export type MembershipRequestWithDetails = {
  id: string;
  voterRecord: RequestVoterFields;
  requestNotes: string | undefined;
  /** Untyped snapshots taken at submission. */
  eligibilityWarnings: unknown[];
  seatNumber: number | null;
  submittedAt: Date;
  /**
   * A replacement's outgoing member: the ACTIVE row whose Exit Report is
   * paired with this Submission (ticket 09). Null for a plain add.
   */
  replaces: { voterRecordId: string; name: string } | null;
};

const getCommitteeName = (committeeList: CommitteeList) => {
  if (committeeList.cityTown === "ROCHESTER") {
    return `${committeeList.cityTown}, ${committeeList.legDistrict}, ${committeeList.electionDistrict}`;
  }

  return `${committeeList.cityTown}, ${committeeList.electionDistrict}`;
};

type CommitteeGroup = {
  committeeList: CommitteeList;
  submissions: MembershipRequestWithDetails[];
  exitReports: PendingExitReport[];
};

const countLabel = (n: number, singular: string, plural: string) =>
  `${n} ${n === 1 ? singular : plural}`;

const CommitteeRequests: React.FC = async () => {
  const permissions = await getServerSession();

  if (
    !permissions?.user?.privilegeLevel ||
    !hasPrivilegeFor(permissions?.user?.privilegeLevel, PrivilegeLevel.Admin)
  ) {
    return (
      <PageAccessDenied
        action={
          <Button variant="outline" asChild>
            <Link href="/committees">Back to committees</Link>
          </Button>
        }
      >
        Pending committee requests are reviewed by Admins.
      </PageAccessDenied>
    );
  }

  let activeTermId: string;
  try {
    activeTermId = await getActiveTermId();
  } catch {
    return (
      <StatusPanel
        icon={CalendarX}
        tone="warning"
        title="No active term"
        action={
          <Button variant="outline" asChild>
            <Link href="/admin/terms">Go to terms</Link>
          </Button>
        }
      >
        Committee requests belong to a term. Set the active term first.
      </StatusPanel>
    );
  }

  // SRS 1.2 — Query SUBMITTED CommitteeMemberships instead of CommitteeRequests.
  // Pending Exit Reports live on the outgoing member's ACTIVE row.
  const [pendingMemberships, exitReportedMemberships] = await Promise.all([
    prisma.committeeMembership.findMany({
      where: { status: MembershipStatus.SUBMITTED, termId: activeTermId },
      include: {
        committeeList: true,
        voterRecord: { select: REQUEST_VOTER_SELECT },
        replacedMember: {
          select: {
            voterRecord: { select: VOTER_NAME_SELECT },
          },
        },
      },
    }),
    prisma.committeeMembership.findMany({
      where: pendingExitReportWhere(activeTermId),
      orderBy: { exitReportedAt: "asc" },
      include: { ...PENDING_EXIT_REPORT_INCLUDE, committeeList: true },
    }),
  ]);

  const groups = new Map<number, CommitteeGroup>();
  const groupFor = (committeeList: CommitteeList) => {
    let group = groups.get(committeeList.id);
    if (!group) {
      group = { committeeList, submissions: [], exitReports: [] };
      groups.set(committeeList.id, group);
    }
    return group;
  };

  for (const m of pendingMemberships) {
    const meta = pendingSubmissionMetadataSchema.parse(m.submissionMetadata ?? {});
    groupFor(m.committeeList).submissions.push({
      id: m.id,
      voterRecord: m.voterRecord,
      requestNotes: meta.requestNotes,
      eligibilityWarnings: meta.eligibilityWarnings ?? [],
      seatNumber: m.seatNumber,
      submittedAt: m.submittedAt,
      replaces: m.replacedMember
        ? {
            voterRecordId: m.replacedMember.voterRecord.VRCNUM,
            name: personName(
              m.replacedMember.voterRecord,
              m.replacedMember.voterRecord.VRCNUM,
            ),
          }
        : null,
    });
  }

  // No id means no report is "own"; Admin context is shown either way.
  const viewer = { userId: permissions.user.id ?? "", isAdmin: true };
  for (const m of exitReportedMemberships) {
    const report = toPendingExitReport(m, viewer);
    if (report) groupFor(m.committeeList).exitReports.push(report);
  }

  // By committee id; the queries return committees in no set order.
  const committeeGroups = [...groups.values()].sort(
    (a, b) => a.committeeList.id - b.committeeList.id,
  );
  const submissionCount = pendingMemberships.length;
  const exitCount = committeeGroups.reduce(
    (n, g) => n + g.exitReports.length,
    0,
  );

  // The heading must stay mounted across router.refresh() (including when the
  // list empties) so React keeps the element: Exit Report decisions focus it.
  const heading = (
    <h1 id={REQUESTS_HEADING_ID} tabIndex={-1} className="text-lg font-semibold outline-none">
      Pending requests
    </h1>
  );

  return (
    <PageContainer>
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {heading}
            {committeeGroups.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {[
                  countLabel(committeeGroups.length, "committee", "committees"),
                  countLabel(submissionCount, "submission", "submissions"),
                  countLabel(exitCount, "reported exit", "reported exits"),
                ].join(" · ")}
              </p>
            )}
          </div>
          {committeeGroups.length > 0 && (
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin/meetings">Process in bulk via Meetings</Link>
            </Button>
          )}
        </div>
        {committeeGroups.length === 0 ? (
          <StatusPanel
            size="section"
            icon={Inbox}
            title="No pending requests"
            className="rounded-md border"
          >
            New submissions and reported exits from Leaders show up here.
          </StatusPanel>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Review and reject individually below. Confirmations are processed
              via a meeting record.
            </p>
            {committeeGroups.map(({ committeeList, submissions, exitReports }) => {
              const headingId = `committee-${committeeList.id}-heading`;
              return (
                <section key={committeeList.id} aria-labelledby={headingId}>
                  <h2
                    id={headingId}
                    className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 px-1 text-sm font-medium"
                  >
                    <span>{getCommitteeName(committeeList)}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {submissions.length + exitReports.length} pending
                    </span>
                  </h2>
                  <div className="divide-y rounded-md border bg-white text-sm">
                    {submissions.length > 0 && (
                      <ul className="divide-y" aria-label="Submissions">
                        {submissions.map((request) => (
                          <RequestRow request={request} key={request.id} />
                        ))}
                      </ul>
                    )}
                    {exitReports.length > 0 && (
                      <ExitReportList reports={exitReports} />
                    )}
                  </div>
                </section>
              );
            })}
          </>
        )}
      </div>
    </PageContainer>
  );
};

export default CommitteeRequests;
