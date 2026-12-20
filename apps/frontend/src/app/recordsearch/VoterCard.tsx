import React from "react";
import type { MembershipType, VoterRecord } from "@prisma/client";

import { VILLAGE_WARD_LABEL } from "@voter-file-tool/shared-validators";

import { Badge } from "~/components/ui/badge";
import { formatCalendarDateNumeric } from "~/lib/dateUtils";
import { getTown, getVillageWard } from "~/lib/voterRecordFormatters";
import {
  ageOn,
  fullName,
  mailtoHref,
  presentText,
  streetAddress,
  telHref,
  voterLegDistrict,
} from "~/lib/voterSummary";

/** SRS 2.1a — optional submission contact overrides (prefer over voter record when displaying committee member). */
export type SubmissionContactOverrides = {
  email?: string | null;
  phone?: string | null;
};

type Field = { label: string; value: React.ReactNode };

/** A titled `dl` of the fields that have a value; nothing when none do. */
function Section({
  title,
  heading: Heading,
  fields,
}: {
  title: string;
  heading: "h3" | "h4";
  fields: Field[];
}) {
  const shown = fields.filter(
    ({ value }) => value !== null && value !== undefined,
  );
  if (shown.length === 0) return null;
  return (
    <section className="border-t px-4 py-3">
      <Heading className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </Heading>
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">
        {shown.map(({ label, value }) => (
          <React.Fragment key={label}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="break-words text-slate-900">{value}</dd>
          </React.Fragment>
        ))}
      </dl>
    </section>
  );
}

/** The text as a link when it has an href, else plain. */
function ContactValue({ text, href }: { text: string; href: string | null }) {
  if (href === null) return <>{text}</>;
  return (
    <a
      href={href}
      className="rounded-sm underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
    >
      {text}
    </a>
  );
}

const calendarDate = (date: Date | string | null) =>
  date ? presentText(formatCalendarDateNumeric(date)) : null;

/**
 * One voter's details in sections, with empty fields left out. Used by record
 * search (pane and sheet), the committees workspace drawer and the voter tables'
 * details popover.
 */
export const VoterCard = ({
  record,
  committee,
  membershipType,
  submissionMetadata,
  status,
  actions,
  headingLevel = "h2",
  showName = true,
}: {
  record: VoterRecord;
  committee?: boolean;
  membershipType?: MembershipType | null;
  /** SRS 2.1a — when present, display email/phone from submission over voter record. */
  submissionMetadata?: SubmissionContactOverrides | null;
  /** Under the name: where the voter stands with a committee, e.g. the member badge or "Pending for ED 6". */
  status?: React.ReactNode;
  /** Under the status: what the viewer can do next, e.g. a link to the voter's ED. */
  actions?: React.ReactNode;
  /** The name's heading; "h3" under a titled container such as a drawer. */
  headingLevel?: "h2" | "h3";
  /** False when the container's `h2` title is already the voter's name. */
  showName?: boolean;
}) => {
  // SRS 2.1a: Prefer submission contact over voter record (BOE imports overwrite VoterRecord; submission preserves leader-provided contact).
  const email = presentText(submissionMetadata?.email ?? record.email);
  const phone = presentText(submissionMetadata?.phone ?? record.telephone);
  const age = ageOn(record.DOB);
  const summary = [
    presentText(record.party),
    age === null ? null : `Age ${age}`,
    presentText(record.gender),
  ].filter((part) => part !== null);
  const cityLine = [
    presentText(record.city),
    [presentText(record.state), presentText(record.zipCode)]
      .filter((part) => part !== null)
      .join(" "),
  ]
    .filter(Boolean)
    .join(", ");

  const Name = headingLevel;
  const heading = showName && headingLevel === "h3" ? "h4" : "h3";

  return (
    <div className="max-w-xl bg-white text-sm">
      <div className="space-y-2 px-4 py-3">
        <div>
          {showName && (
            <Name className="break-words text-base font-semibold text-slate-900">
              {fullName(record)}
            </Name>
          )}
          {summary.length > 0 && (
            <p className="text-slate-600">{summary.join(" · ")}</p>
          )}
        </div>
        {committee && membershipType != null && (
          <Badge variant="secondary" hoverable={false}>
            {membershipType === "APPOINTED" ? "Appointed" : "Petitioned"}
          </Badge>
        )}
        {status}
        {actions}
      </div>
      <Section
        title="Contact"
        heading={heading}
        fields={[
          {
            label: "Phone",
            value: phone && <ContactValue text={phone} href={telHref(phone)} />,
          },
          {
            label: "Email",
            value: email && (
              <ContactValue text={email} href={mailtoHref(email)} />
            ),
          },
        ]}
      />
      <Section
        title="Address"
        heading={heading}
        fields={[
          { label: "Street", value: streetAddress(record, committee) },
          { label: "City", value: presentText(cityLine) },
          { label: "Town", value: getTown(record) },
          { label: VILLAGE_WARD_LABEL, value: getVillageWard(record) },
        ]}
      />
      {/* ui-makeover/20 decides the rest of the LTED fields; they go here. */}
      <Section
        title="Districts"
        heading={heading}
        fields={[
          { label: "Legislative", value: voterLegDistrict(record) },
          { label: "Election", value: record.electionDistrict },
          {
            label: "County leg.",
            value: presentText(record.countyLegDistrict),
          },
          {
            label: "Assembly",
            value: presentText(record.stateAssmblyDistrict),
          },
          { label: "Senate", value: presentText(record.stateSenateDistrict) },
          {
            label: "Congress",
            value: presentText(record.congressionalDistrict),
          },
        ]}
      />
      <Section
        title="Voter record"
        heading={heading}
        fields={[
          { label: "Born", value: calendarDate(record.DOB) },
          { label: "Registered", value: calendarDate(record.originalRegDate) },
          { label: "Voter ID", value: presentText(record.VRCNUM) },
        ]}
      />
    </div>
  );
};
