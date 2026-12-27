import {
  canonicalEmailSchema,
  canonicalizeAuthEmail,
} from "@voter-file-tool/shared-validators";

type AllowedRecipients = "everyone" | ReadonlySet<string>;

/**
 * Reads EMAIL_ALLOWED_TO: `*`, or addresses separated by commas. Anything else
 * allows nobody, so a typo can't email people who weren't meant to be.
 */
export function parseAllowedTo(setting: string | undefined): AllowedRecipients {
  const value = setting?.trim();
  if (!value) return new Set();
  if (value === "*") return "everyone";

  const entries = value
    .split(",")
    .map((entry) => canonicalEmailSchema.safeParse(entry));
  if (entries.some(({ success }) => !success)) {
    console.error(
      "EMAIL_ALLOWED_TO must be * or email addresses separated by commas. Until it is fixed, no email is sent.",
    );
    return new Set();
  }
  return new Set(entries.flatMap(({ data }) => data ?? []));
}

export const mayEmail = (allowed: AllowedRecipients, to: string): boolean =>
  allowed === "everyone" || allowed.has(canonicalizeAuthEmail(to));
