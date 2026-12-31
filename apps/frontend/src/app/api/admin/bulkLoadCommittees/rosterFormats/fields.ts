import { LEG_DISTRICT_SENTINEL } from "@voter-file-tool/shared-validators";

/**
 * Format-neutral readers for the scalar fields every roster format carries under a
 * different column name. A format's parser owns where a value comes from; these own
 * what counts as a valid value once it's read.
 */

/** Zero-padded district strings ("006") are base-10 integers, never octal. */
export const parseDistrict = (value: string): number | null => {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return parsed > 0 ? parsed : null;
};

/** Ward "000" is a town without districts, not a bad value; a blank one is still unreadable. */
export const parseRosterLegDistrict = (value: string): number | null =>
  /^0+$/.test(value) ? LEG_DISTRICT_SENTINEL : parseDistrict(value);
