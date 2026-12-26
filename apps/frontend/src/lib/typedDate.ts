import { isValid, parse } from "date-fns";

/** Formats that may be complete while someone is still typing: each ends in a four-digit year. */
const WHOLE_FORMATS = [
  "M/d/yyyy",
  "M-d-yyyy",
  "M.d.yyyy",
  "yyyy-M-d",
  "MMM d yyyy",
  "MMM d, yyyy",
  "MMMM d yyyy",
  "MMMM d, yyyy",
];
/** Read only once the field is left, so "11/3/2" isn't taken for 2002 on the way to 2026. */
const SHORT_YEAR_FORMATS = ["M/d/yy", "M-d-yy", "M.d.yy"];

/**
 * The day `text` names, at local midnight, or null when it names none: half
 * typed, impossible (02/30/2026) or in no format read here. A two-digit year
 * counts only with `finished`, for a field that has been left.
 */
export function parseTypedDate(text: string, finished = false): Date | null {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const formats = /\d{4}$|^\d{4}-/.test(trimmed)
    ? WHOLE_FORMATS
    : finished && /\d{2}$/.test(trimmed)
      ? SHORT_YEAR_FORMATS
      : [];
  for (const f of formats) {
    const d = parse(trimmed, f, new Date(2000, 0, 1));
    if (isValid(d)) return d;
  }
  return null;
}

/**
 * Adds the slashes and leading zeros while someone types at the end of the
 * field: 11032026 and 11/3/2026 both become 11/03/2026. Deleting, a month's
 * name and a pasted 2026-11-03 are left as typed.
 */
export function formatTypedDate(text: string, before: string): string {
  if (text.length <= before.length) return text;
  if (/[^\d/.\- ]/.test(text) || /^\d{4}-/.test(text)) return text;
  const parts = [""];
  for (const ch of text) {
    const at = parts.length - 1;
    const part = parts[at]!;
    if (!/\d/.test(ch)) {
      if (part && at < 2) {
        parts[at] = part.padStart(2, "0");
        parts.push("");
      }
    } else if (at === 2) {
      if (part.length < 4) parts[at] = part + ch;
    } else if (!part && Number(ch) > (at === 0 ? 1 : 3)) {
      // No month starts with 2 to 9, and no day with 4 to 9.
      parts[at] = `0${ch}`;
      parts.push("");
    } else if (at === 0 && Number(part + ch) > 12) {
      parts[0] = `0${part}`;
      if (Number(ch) > 3) parts.push(`0${ch}`, "");
      else parts.push(ch);
    } else {
      parts[at] = part + ch;
      if (part) parts.push("");
    }
  }
  return parts.join("/");
}
