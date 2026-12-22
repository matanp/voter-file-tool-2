/**
 * Short texts for showing one voter: the result row's second line, the detail
 * view's name and age, and contact links. Pure, so the row's rules are testable
 * without rendering it.
 */
import type { VoterRecord } from "@prisma/client";

import type { FieldName } from "~/app/recordsearch/fieldsConfig";
import { formatCalendarDateNumeric } from "~/lib/dateUtils";
import { normalizeTownCode, parseDistrictValue } from "~/lib/lted/digitParsing";
import { lookupCityTown } from "~/lib/lted/monroeTownCodes";

/** The trimmed text, or null when there's nothing to show. */
export function presentText(
  value: string | number | null | undefined,
): string | null {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

/** First, middle and last name plus suffix: "ALEX Q SAMPLE JR". */
export function fullName(
  record: Pick<
    VoterRecord,
    "firstName" | "middleInitial" | "lastName" | "suffixName"
  >,
): string {
  return [
    record.firstName,
    record.middleInitial,
    record.lastName,
    record.suffixName,
  ]
    .map(presentText)
    .filter((part) => part !== null)
    .join(" ");
}

/**
 * Age in whole years on `today`'s local calendar day. A DOB is a calendar date
 * stored at UTC midnight, so its UTC parts are the date. Null when it's missing,
 * invalid or in the future. API responses carry the DOB as a string.
 */
export function ageOn(
  dob: Date | string | null | undefined,
  today: Date = new Date(),
): number | null {
  if (!dob) return null;
  const born = new Date(dob);
  if (Number.isNaN(born.getTime())) return null;
  const monthDiff = today.getMonth() - born.getUTCMonth();
  const hadBirthday =
    monthDiff > 0 || (monthDiff === 0 && today.getDate() >= born.getUTCDate());
  const age =
    today.getFullYear() - born.getUTCFullYear() - (hadBirthday ? 0 : 1);
  return age >= 0 ? age : null;
}

/** The town's name from `townCode`, or null. Not the postal `city`. */
function townName(record: Pick<VoterRecord, "townCode">): string | null {
  const code = normalizeTownCode(record.townCode);
  return code ? lookupCityTown(code, "strict") : null;
}

/** The committee LD, from the voter file's `L_T` ("017" → 17). */
export function voterLegDistrict(
  record: Pick<VoterRecord, "L_T">,
): number | null {
  return parseDistrictValue(record.L_T);
}

const labelled = (label: string, value: string | null) =>
  value === null ? null : `${label} ${value}`;

/**
 * How a searched field reads on a result row. Searchable fields that are missing
 * here (name, street, party, ED…) are always on the row already.
 */
const SEARCHED_FIELD_TEXT: Readonly<
  Record<FieldName, (record: VoterRecord) => string | null>
> = {
  VRCNUM: (r) => labelled("ID", presentText(r.VRCNUM)),
  DOB: (r) =>
    r.DOB
      ? labelled("Born", presentText(formatCalendarDateNumeric(r.DOB)))
      : null,
  halfAddress: (r) => {
    const half = presentText(r.halfAddress);
    // The BOE file writes 0 for "none".
    return half === "0" ? null : labelled("Half address", half);
  },
  city: (r) => {
    const city = presentText(r.city);
    const town = townName(r);
    // With no town the row shows the city itself.
    return town === null || city?.toUpperCase() === town
      ? null
      : labelled("City", city);
  },
  zipCode: (r) => labelled("Zip", presentText(r.zipCode)),
  countyLegDistrict: (r) =>
    labelled("County leg.", presentText(r.countyLegDistrict)),
  stateAssmblyDistrict: (r) =>
    labelled("Assembly", presentText(r.stateAssmblyDistrict)),
  stateSenateDistrict: (r) =>
    labelled("Senate", presentText(r.stateSenateDistrict)),
  telephone: (r) => presentText(r.telephone),
  email: (r) => presentText(r.email),
};

/** Values of searched fields that the row doesn't otherwise show. */
export function searchedFieldDetails(
  record: VoterRecord,
  searchedFields: readonly FieldName[],
): string[] {
  return searchedFields
    .map((name) => SEARCHED_FIELD_TEXT[name]?.(record) ?? null)
    .filter((text) => text !== null);
}

/**
 * The street address, or null when the record has no street. With `committee`,
 * the committee address override wins.
 */
export function streetAddress(
  record: VoterRecord,
  committee?: boolean,
): string | null {
  const override = committee ? presentText(record.addressForCommittee) : null;
  if (override !== null) return override;
  const street = presentText(record.street);
  if (street === null) return null;
  return [
    presentText(record.houseNum),
    street,
    labelled("APT", presentText(record.apartment)),
  ]
    .filter((part) => part !== null)
    .join(" ");
}

/**
 * A result row's second line, part by part: address, town, LD and ED (what tells
 * same-name voters apart), then any searched field that isn't already shown.
 */
export function voterRowLine(
  record: VoterRecord,
  searchedFields: readonly FieldName[],
): string[] {
  const ld = voterLegDistrict(record);
  return [
    streetAddress(record),
    townName(record) ?? presentText(record.city),
    ld === null ? null : `LD ${ld}`,
    labelled("ED", presentText(record.electionDistrict)),
    ...searchedFieldDetails(record, searchedFields),
  ].filter((part) => part !== null);
}

/** `tel:` for a ten-digit number; null when the file's number is malformed. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"))
    ? `tel:${digits}`
    : null;
}

/** `mailto:` for a plain address; null for anything else in the field. */
export function mailtoHref(email: string): string | null {
  const address = email.trim();
  return /^[^\s@?&]+@[^\s@?&]+$/.test(address) ? `mailto:${address}` : null;
}
