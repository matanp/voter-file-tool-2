import { LEG_DISTRICT_SENTINEL } from './constants';

/**
 * The district to store for a ward number read from a file. The voter file
 * writes ward 000 where a town has no wards.
 */
export function legDistrictFromWard(ward: number): number {
  return ward === 0 ? LEG_DISTRICT_SENTINEL : ward;
}

/** False for a town without legislative districts, and when none is given. */
export function hasLegDistrict(committee: {
  legDistrict?: number | null | undefined;
}): boolean {
  return committee.legDistrict != null && committee.legDistrict > 0;
}

/** "LD 17", or null when there is no district to name. */
export function legDistrictLabel(
  legDistrict: number | null | undefined,
): string | null {
  return hasLegDistrict({ legDistrict }) ? `LD ${legDistrict}` : null;
}

type NamedCommittee = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
};

/**
 * The label's parts: ["GREECE", "LD 1", "ED 5"], or spelled out for screen
 * readers: ["GREECE", "Legislative District 1", "Election District 5"]. No LD
 * part for towns without one.
 */
export function committeeLabelParts(
  committee: NamedCommittee,
  { spelledOut = false }: { spelledOut?: boolean } = {},
): string[] {
  const ld = spelledOut ? 'Legislative District' : 'LD';
  const ed = spelledOut ? 'Election District' : 'ED';
  return [
    committee.cityTown,
    ...(hasLegDistrict(committee) ? [`${ld} ${committee.legDistrict}`] : []),
    `${ed} ${committee.electionDistrict}`,
  ];
}

/** "GREECE · LD 1 · ED 5" (no LD for towns without one). */
export function committeeLabel(committee: NamedCommittee): string {
  return committeeLabelParts(committee).join(' · ');
}
