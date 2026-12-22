/**
 * What the synthetic build may touch: a database on this machine whose name ends `_synthetic`.
 * The build drops and recreates that database, so the check runs before anything connects.
 */

export const DEFAULT_DATABASE = "vft_synthetic";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const DATABASE_NAME = /^[a-z_][a-z0-9_]*_synthetic$/;

export type SyntheticTarget = {
  /** Connection URL for the synthetic database. */
  url: string;
  /** Same server, the `postgres` maintenance database: for DROP and CREATE DATABASE. */
  adminUrl: string;
  database: string;
  host: string;
};

/**
 * Takes any local Postgres URL (its database part is ignored) and the target database name, and
 * returns the URLs to use. Throws unless the server is local and the name ends `_synthetic`.
 */
export function resolveSyntheticTarget(
  serverUrl: string,
  database: string,
): SyntheticTarget {
  let parsed: URL;
  try {
    parsed = new URL(serverUrl);
  } catch {
    throw new Error(
      "Refusing synthetic build: the server URL is not a valid URL",
    );
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error(
      "Refusing synthetic build: the server URL is not a postgres:// URL",
    );
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing synthetic build: host ${parsed.hostname} is not local (localhost, 127.0.0.1 or ::1)`,
    );
  }
  // Prisma and pg let a ?host= (or ?hostaddr=) parameter override the URL's host.
  for (const key of ["host", "hostaddr"]) {
    if (parsed.searchParams.has(key)) {
      throw new Error(
        `Refusing synthetic build: the server URL sets ?${key}=, which overrides its host`,
      );
    }
  }
  if (!DATABASE_NAME.test(database)) {
    throw new Error(
      `Refusing synthetic build: database "${database}" must be lowercase letters, digits and underscores, ending in _synthetic`,
    );
  }

  const withDatabase = (name: string) => {
    const url = new URL(parsed.toString());
    url.pathname = `/${name}`;
    return url.toString();
  };
  return {
    url: withDatabase(database),
    adminUrl: withDatabase("postgres"),
    database,
    host: `${parsed.hostname}:${parsed.port || "5432"}`,
  };
}

/** The stamp written as the database's comment once a build finishes. 06 reads it for a badge. */
export type SyntheticMarker = {
  synthetic: true;
  generator: "vft-synthetic";
  version: number;
  profile: "small";
  seed: number;
  builtAt: string;
};

export function markerComment(marker: SyntheticMarker): string {
  return JSON.stringify(marker);
}

export function parseMarker(
  comment: string | null | undefined,
): SyntheticMarker | null {
  if (!comment) return null;
  try {
    const value = JSON.parse(comment) as Partial<SyntheticMarker>;
    return value.synthetic === true && value.generator === "vft-synthetic"
      ? (value as SyntheticMarker)
      : null;
  } catch {
    return null;
  }
}
