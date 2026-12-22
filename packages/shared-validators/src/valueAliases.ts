import type { SearchQueryField } from './schemas/report';

/** Voter record fields whose spellings an Admin can group. */
export const VALUE_ALIAS_FIELDS = ['city'] as const;

export type ValueAliasField = (typeof VALUE_ALIAS_FIELDS)[number];

export type ValueAlias = {
  field: string;
  variant: string;
  preferred: string;
};

/** The part of a Prisma client this file needs. */
type ValueAliasClient = {
  voterValueAlias: {
    findMany: (args: {
      where: { field: { in: string[] } };
      select: { field: true; variant: true; preferred: true };
    }) => PromiseLike<ValueAlias[]>;
  };
};

function isAliasField(name: string): name is ValueAliasField {
  return (VALUE_ALIAS_FIELDS as readonly string[]).includes(name);
}

/**
 * Replaces each value with every spelling in its group. A variant expands to
 * its whole group too, so a saved query that names one still finds everyone.
 */
export function expandValueAliases(
  searchQuery: SearchQueryField[],
  aliases: ValueAlias[]
): SearchQueryField[] {
  return searchQuery.map((entry) => {
    if (!isAliasField(entry.field) || !('values' in entry)) return entry;
    const fieldAliases = aliases.filter((a) => a.field === entry.field);
    const values = new Set<string>();
    for (const value of entry.values) {
      if (typeof value !== 'string') continue;
      const preferred =
        fieldAliases.find((a) => a.variant === value)?.preferred ?? value;
      values.add(preferred);
      for (const alias of fieldAliases) {
        if (alias.preferred === preferred) values.add(alias.variant);
      }
    }
    return { field: entry.field, values: [...values] };
  });
}

/**
 * Expands a normalized search query with the aliases stored in the database.
 * Record search and the voter list export must both use this, or an export
 * would miss voters the search showed.
 */
export async function applyValueAliases(
  client: ValueAliasClient,
  searchQuery: SearchQueryField[]
): Promise<SearchQueryField[]> {
  const fields = searchQuery.map((entry) => entry.field).filter(isAliasField);
  if (fields.length === 0) return searchQuery;
  const aliases = await client.voterValueAlias.findMany({
    where: { field: { in: fields } },
    select: { field: true, variant: true, preferred: true },
  });
  return expandValueAliases(searchQuery, aliases);
}
