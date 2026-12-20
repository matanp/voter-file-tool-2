import {
  STATEWIDE_FIELDS,
  STATEWIDE_VOTER_COLUMNS,
  type ColumnMapping,
} from "./layout";

/** All-text landing table for `COPY`. Unlogged: it's rebuilt from the file on every run. */
export const STAGING_TABLE = "statewide_voter_staging";

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function createStagingTableSql(): string {
  const columns = STATEWIDE_FIELDS.map((f) => `  ${quoteIdent(f)} text`).join(",\n");
  return `CREATE UNLOGGED TABLE ${STAGING_TABLE} (\n${columns}\n)`;
}

export function copyIntoStagingSql(): string {
  return `COPY ${STAGING_TABLE} FROM STDIN WITH (FORMAT csv)`;
}

const DATE_FIELDS = STATEWIDE_VOTER_COLUMNS.filter((c) => c.transform === "date").map(
  (c) => c.field,
);

/**
 * Counts, per date field, the values that are neither blank nor a real `YYYYMMDD` date. The
 * transform's `::date` cast would accept other shapes (`250630` reads as 2025-06-30), and on an
 * impossible date (`20250231`) it fails with the value in the error message, which would print
 * a voter's data. Checking first stops the load with counts only. `pg_input_is_valid` needs
 * Postgres 16 or later.
 */
export function badDateCountsSql(): string {
  const counts = DATE_FIELDS.map((f) => {
    const v = `btrim(${quoteIdent(f)})`;
    return `count(*) FILTER (WHERE ${v} <> '' AND (${v} !~ '^[0-9]{8}$' OR NOT pg_input_is_valid(${v}, 'date'))) AS ${quoteIdent(f)}`;
  }).join(",\n  ");
  return `SELECT\n  ${counts}\nFROM ${STAGING_TABLE}`;
}

function columnExpression({ field, transform }: ColumnMapping): string {
  const raw = `s.${quoteIdent(field)}`;
  // Non-key fields are trimmed: the file pads some (PREVCOUNTY is often a lone space, and
  // RSTREETNAME is often padded), and whitespace-only means blank. Keys stay exactly as given.
  const trimmed = `NULLIF(btrim(${raw}), '')`;
  switch (transform) {
    case "required":
      // Blank or whitespace-only becomes NULL so NOT NULL rejects it; anything else is kept raw.
      return `CASE WHEN btrim(${raw}) = '' THEN NULL ELSE ${raw} END`;
    case "text":
      return trimmed;
    case "upper":
      return `upper(${trimmed})`;
    case "date":
      return `${trimmed}::date`;
  }
}

/**
 * The one set-based transform from staging into `StatewideVoter`.
 * $1 = snapshot date (the file's), $2 = `StatewideVoterImport.id`.
 */
export function transformSql(): string {
  const targets = [
    ...STATEWIDE_VOTER_COLUMNS.map((c) => quoteIdent(c.column)),
    `"importedFrom"`,
    `"lastSeenImportId"`,
  ].join(", ");
  const values = [
    ...STATEWIDE_VOTER_COLUMNS.map(columnExpression),
    `$1::date`,
    `$2::int`,
  ].join(",\n  ");
  return `INSERT INTO "StatewideVoter" (${targets})\nSELECT\n  ${values}\nFROM ${STAGING_TABLE} s`;
}

/**
 * The table's constraints and indexes as drop and create statements, read from the catalog so
 * they always match the migration. Creates are ordered so the primary key comes back before
 * anything that could depend on it.
 */
export const TABLE_STRUCTURE_SQL = `
SELECT kind, drop_sql, create_sql FROM (
  SELECT
    'constraint' AS kind,
    CASE c.contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 ELSE 3 END AS create_order,
    format('ALTER TABLE %s DROP CONSTRAINT %I', c.conrelid::regclass, c.conname) AS drop_sql,
    format('ALTER TABLE %s ADD CONSTRAINT %I %s', c.conrelid::regclass, c.conname,
           pg_get_constraintdef(c.oid)) AS create_sql
  FROM pg_constraint c
  WHERE c.conrelid = '"StatewideVoter"'::regclass AND c.contype IN ('p', 'u', 'f')
  UNION ALL
  SELECT
    'index',
    4,
    format('DROP INDEX %s', i.indexrelid::regclass),
    pg_get_indexdef(i.indexrelid)
  FROM pg_index i
  WHERE i.indrelid = '"StatewideVoter"'::regclass
    AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid
                    AND c.conrelid = i.indrelid)
) structure
ORDER BY create_order, create_sql`;
