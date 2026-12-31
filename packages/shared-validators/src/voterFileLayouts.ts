import { z } from 'zod';

/**
 * The voter file formats the import can read. The columns are in
 * `packages/voter-import-processor/src/layouts`, which must have a layout for every id here.
 */
export const VOTER_FILE_LAYOUTS = {
  monroe: { name: 'Monroe County voter file', countyCode: '28' },
  onondaga: { name: 'Onondaga County voter file', countyCode: '34' },
} as const satisfies Record<string, { name: string; countyCode: string }>;

export type VoterFileLayoutId = keyof typeof VOTER_FILE_LAYOUTS;

export const VOTER_FILE_LAYOUT_IDS = Object.keys(
  VOTER_FILE_LAYOUTS,
) as VoterFileLayoutId[];

export const voterFileLayoutIdSchema = z.enum(VOTER_FILE_LAYOUT_IDS);

const MONROE_COUNTY_CODE = '28';

/**
 * The county whose voters this database holds, as the state's two-digit code. Monroe unless
 * `DATABASE_COUNTY_CODE` is set. Server only: the browser can't read the variable.
 */
export function databaseCountyCode(): string {
  return process.env.DATABASE_COUNTY_CODE || MONROE_COUNTY_CODE;
}

export function layoutsForCounty(countyCode: string): VoterFileLayoutId[] {
  return VOTER_FILE_LAYOUT_IDS.filter(
    (id) => VOTER_FILE_LAYOUTS[id].countyCode === countyCode,
  );
}

/**
 * Why a file with this layout can't be imported here, or null when it can. Voter IDs repeat
 * across counties, so another county's file would overwrite this one's voters.
 */
export function layoutCountyRefusal(layoutId: VoterFileLayoutId): string | null {
  const { name, countyCode } = VOTER_FILE_LAYOUTS[layoutId];
  return countyCode === databaseCountyCode()
    ? null
    : `The ${name} can't be imported here: this database holds another county's voters.`;
}
