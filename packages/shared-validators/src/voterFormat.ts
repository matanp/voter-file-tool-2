/**
 * The keys are required so that a query or response type that leaves a part
 * out, such as the suffix, fails to compile instead of printing a shorter name.
 */
export type VoterNameParts = {
  firstName: string | null | undefined;
  middleInitial: string | null | undefined;
  lastName: string | null | undefined;
  suffixName: string | null | undefined;
};

/** Required keys for the same reason as `VoterNameParts`. */
export type VoterStreetAddressParts = {
  houseNum: number | null | undefined;
  /** The county's code: "0" for none, "-1" for a half. */
  halfAddress: string | null | undefined;
  street: string | null | undefined;
  apartment: string | null | undefined;
};

export type VoterAddressParts = VoterStreetAddressParts & {
  resAddrLine2: string | null | undefined;
  resAddrLine3: string | null | undefined;
  city: string | null | undefined;
  state: string | null | undefined;
  zipCode: string | null | undefined;
  zipSuffix: string | null | undefined;
};

/** Trims, and collapses runs of spaces; blank for a missing value. */
const clean = (part: string | null | undefined): string =>
  (part ?? '').trim().replace(/\s+/g, ' ');

const joinParts = (
  parts: (string | null | undefined)[],
  separator = ' '
): string => parts.map(clean).filter(Boolean).join(separator);

/** "ALEX Q SAMPLE JR", or "" when every part is blank. */
export function formatVoterName(voter: VoterNameParts): string {
  return joinParts([
    voter.firstName,
    voter.middleInitial,
    voter.lastName,
    voter.suffixName,
  ]);
}

/** "SAMPLE, ALEX Q JR", for lists sorted by last name. Drops the initial's period. */
export function formatVoterNameLastFirst(voter: VoterNameParts): string {
  return joinParts(
    [
      voter.lastName,
      joinParts([
        voter.firstName,
        clean(voter.middleInitial).replace(/\.$/, ''),
        voter.suffixName,
      ]),
    ],
    ', '
  );
}

/** "1/2" for the county's -1, "" for its 0; any other value as stored. */
export function formatHalfAddress(value: string | null | undefined): string {
  const half = clean(value);
  if (half === '0') return '';
  return half === '-1' ? '1/2' : half;
}

/**
 * The stored values a searched half address stands for. Screens print the
 * county's -1 as "1/2", so a search for "1/2" has to find it.
 */
export function halfAddressSearchValues(value: string): string[] {
  const half = clean(value);
  return half === '1/2' ? ['1/2', '-1'] : [half];
}

/** "LOT 5", "UNIT3" or "# 7": the stored apartment already says what it is. */
const UNIT_WORD =
  /^(#|(APT|APARTMENT|UNIT|LOT|STE|SUITE|FL|FLOOR|RM|ROOM|BLDG)([\s.#-]|\d))/i;

function formatApartment(value: string | null | undefined): string {
  const apartment = clean(value);
  return apartment === '' || UNIT_WORD.test(apartment)
    ? apartment
    : `APT ${apartment}`;
}

/**
 * "123 1/2 MAIN ST APT 4", from the parts that exist. The roster import compares
 * this text with the county's roster file, so a new format can hold members back
 * as address mismatches.
 */
export function formatVoterStreetAddress(
  voter: VoterStreetAddressParts
): string {
  return joinParts([
    voter.houseNum ? String(voter.houseNum) : '',
    formatHalfAddress(voter.halfAddress),
    voter.street,
    formatApartment(voter.apartment),
  ]);
}

/** "City, ST 12345-6789"; any missing part is dropped. */
export function formatCityStateZip(place: {
  city: string | null | undefined;
  state: string | null | undefined;
  zip: string | null | undefined;
  zipSuffix: string | null | undefined;
}): string {
  const zip = clean(place.zip);
  return joinParts([
    joinParts([place.city, place.state], ', '),
    zip && joinParts([zip, place.zipSuffix], '-'),
  ]);
}

/** The whole residential address: "123 1/2 MAIN ST APT 4, ROCHESTER, NY 14604". */
export function formatVoterAddress(voter: VoterAddressParts): string {
  return joinParts(
    [
      joinParts([
        formatVoterStreetAddress(voter),
        voter.resAddrLine2,
        voter.resAddrLine3,
      ]),
      formatCityStateZip({ ...voter, zip: voter.zipCode }),
    ],
    ', '
  );
}
