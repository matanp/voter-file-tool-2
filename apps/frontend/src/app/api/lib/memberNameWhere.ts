import type { Prisma } from "@prisma/client";

/**
 * Prisma `contains` is a SQL `LIKE` / `ILIKE` pattern. `%` and `_` are
 * wildcards there, and `\` is the escape character, so each is matched
 * literally. See Prisma's filtering docs.
 */
export function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Every word must match the first or last name, with wildcards escaped. */
export function memberNameWhere(terms: string[]): Prisma.VoterRecordWhereInput {
  return {
    AND: terms.map((term) => {
      const pattern = escapeLikePattern(term);
      return {
        OR: [
          { firstName: { contains: pattern, mode: "insensitive" } },
          { lastName: { contains: pattern, mode: "insensitive" } },
        ],
      };
    }),
  };
}
