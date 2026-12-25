import type { Prisma } from "@prisma/client";

/**
 * Prisma `contains` is a SQL `LIKE` / `ILIKE` pattern. `%` and `_` are
 * wildcards there, and `\` is the escape character, so each is matched
 * literally. See Prisma's filtering docs.
 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Every word must be part of the first or last name, or be the whole middle
 * initial or suffix, so a name typed as the app prints it ("Jane Q Doe Jr")
 * finds its voter. Wildcards are escaped. A period after the word is optional,
 * as it is in the stored suffix.
 */
export function memberNameWhere(terms: string[]): Prisma.VoterRecordWhereInput {
  return {
    AND: terms.map((term) => {
      const pattern = escapeLikePattern(term);
      const bare = pattern.replace(/\.$/, "");
      // A lone "." leaves nothing, which would match every blank suffix.
      const whole = (bare === "" ? [] : [bare, `${bare}.`]).map((equals) => ({
        equals,
        mode: "insensitive" as const,
      }));
      return {
        OR: [
          { firstName: { contains: pattern, mode: "insensitive" } },
          { lastName: { contains: pattern, mode: "insensitive" } },
          ...whole.map((middleInitial) => ({ middleInitial })),
          ...whole.map((suffixName) => ({ suffixName })),
        ],
      };
    }),
  };
}
