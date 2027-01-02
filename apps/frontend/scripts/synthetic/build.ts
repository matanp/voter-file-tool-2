/**
 * Builds a local database of invented voters, committees and users, for screenshots, QA and CI.
 *
 * Usage (repo root or apps/frontend):
 *   pnpm db:synthetic [--seed N] [--db NAME] [--url postgres://...] [--profile small]
 *
 *   --db    database to (re)create; must end `_synthetic`. Default vft_synthetic.
 *   --seed  generator seed; same seed + same code = same data. Default 1.
 *   --url   any URL for the local Postgres server (its database part is ignored). Default: the
 *           process env's POSTGRES_PRISMA_URL, else the vft-postgres-1 container's credentials.
 *           apps/frontend/.env is never read: it can hold remote URLs.
 *
 * It refuses any host but localhost, drops and recreates the database, runs `prisma migrate
 * deploy`, then loads the data, using the real voter import and BOE flagging code. Last, it writes
 * a JSON marker as the database's comment; a database without one is a half-finished build.
 * See docs/LOCAL_DEVELOPMENT.md, "Synthetic data".
 */

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { Prisma, PrismaClient, type PrivilegeLevel } from "@prisma/client";
import { runBoeEligibilityFlagging } from "@voter-file-tool/shared-prisma";
import { parseVoterFileFromPath } from "@voter-file-tool/voter-import-processor";

import {
  FIRST_ENTRY,
  IMPORT_YEAR,
  MAX_SEATS,
  REQUIRED_PARTY,
  SECOND_ENTRY,
  TERMS,
  generateDataset,
  toBoeCsv,
  type Dataset,
  type TermKey,
} from "./generate";
import { ltedKey } from "./geography";
import {
  DEFAULT_DATABASE,
  markerComment,
  resolveSyntheticTarget,
  type SyntheticTarget,
} from "./guard";
import personas from "./personas.json";

const THIS_FILE = fileURLToPath(import.meta.url);
const FRONTEND_DIR = path.resolve(path.dirname(THIS_FILE), "..", "..");
const CONTAINER = "vft-postgres-1";
const DAY_MS = 24 * 60 * 60 * 1000;

type Args = { seed: number; database: string; url?: string };

function parseArgs(argv: string[]): Args {
  const args: Args = { seed: 1, database: DEFAULT_DATABASE };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => {
      const v = argv[++i];
      if (!v || v.startsWith("--")) throw new Error(`${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case "--":
        break;
      case "--seed": {
        const seed = Number(value());
        if (!Number.isInteger(seed) || seed < 0)
          throw new Error("--seed must be a non-negative integer");
        args.seed = seed;
        break;
      }
      case "--db":
        args.database = value();
        break;
      case "--url":
        args.url = value();
        break;
      case "--profile": {
        const profile = value();
        if (profile !== "small") {
          throw new Error(
            `Profile "${profile}" isn't built yet; only "small" exists`,
          );
        }
        break;
      }
      case "-h":
      case "--help":
        console.log(fs.readFileSync(THIS_FILE, "utf8").split("*/")[0]);
        process.exit(0);
      default:
        throw new Error(`Unknown option ${flag} (see --help)`);
    }
  }
  return args;
}

/** A URL for the local server: --url, else the process env, else the Docker container. */
function serverUrl(args: Args): string {
  if (args.url) return args.url;
  if (process.env.POSTGRES_PRISMA_URL) return process.env.POSTGRES_PRISMA_URL;
  const docker = (...cmd: string[]) =>
    execFileSync("docker", cmd, { encoding: "utf8" }).trim();
  try {
    const user = docker("exec", CONTAINER, "printenv", "POSTGRES_USER");
    const password = docker("exec", CONTAINER, "printenv", "POSTGRES_PASSWORD");
    const port = docker("port", CONTAINER, "5432/tcp")
      .split("\n")[0]!
      .split(":")
      .pop();
    return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@localhost:${port}/postgres`;
  } catch {
    throw new Error(
      `No server URL: pass --url, set POSTGRES_PRISMA_URL in the environment, or start ${CONTAINER}`,
    );
  }
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

async function recreateDatabase(target: SyntheticTarget): Promise<void> {
  const admin = new PrismaClient({
    datasources: { db: { url: target.adminUrl } },
  });
  try {
    // The guard has already checked the name; quote it anyway.
    await admin.$executeRawUnsafe(
      `DROP DATABASE IF EXISTS ${quoteIdent(target.database)} WITH (FORCE)`,
    );
    await admin.$executeRawUnsafe(
      `CREATE DATABASE ${quoteIdent(target.database)}`,
    );
  } finally {
    await admin.$disconnect();
  }
}

function migrate(target: SyntheticTarget): void {
  const result = spawnSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: FRONTEND_DIR,
    // The process env wins over apps/frontend/.env, which Prisma would otherwise read.
    env: { ...process.env, POSTGRES_PRISMA_URL: target.url },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    throw new Error("prisma migrate deploy failed");
  }
}

async function importVoters(prisma: PrismaClient, data: Dataset) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vft-synthetic-"));
  try {
    const results = [];
    for (const [entry, rows] of [
      [FIRST_ENTRY, data.firstEntry],
      [SECOND_ENTRY, data.secondEntry],
    ] as const) {
      const file = path.join(dir, `voters-${IMPORT_YEAR}-${entry}.csv`);
      fs.writeFileSync(file, toBoeCsv(rows));
      results.push(
        await quietly(() =>
          parseVoterFileFromPath(file, IMPORT_YEAR, entry, prisma, "monroe"),
        ),
      );
    }
    return results;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The import code logs every batch; keep the build's output short. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { log, time, timeEnd } = console;
  console.log = () => undefined;
  console.time = () => undefined;
  console.timeEnd = () => undefined;
  try {
    return await fn();
  } finally {
    Object.assign(console, { log, time, timeEnd });
  }
}

async function load(prisma: PrismaClient, data: Dataset, builtAt: Date) {
  const personaId = (key: string) => {
    const user = personas.users.find((u) => u.key === key);
    if (!user) throw new Error(`No persona ${key}`);
    return user.id;
  };
  const adminId = personaId("admin");

  // Singletons the app needs before it renders (see prisma/seed.ts). Migrations insert the
  // governance config and a default term; the config is overwritten and the term replaced below.
  await prisma.user.upsert({
    where: { id: "system" },
    update: {},
    create: {
      id: "system",
      email: "system@internal",
      name: "System",
      privilegeLevel: "Developer",
    },
  });
  const governance = {
    requiredPartyCode: REQUIRED_PARTY,
    maxSeatsPerLted: MAX_SEATS,
    requireAssemblyDistrictMatch: true,
    nonOverridableIneligibilityReasons: [],
    exitReportInstructions:
      "Send the signed resignation letter to committees@example.test, or mail it to the county office.",
  };
  await prisma.committeeGovernanceConfig.upsert({
    where: { id: "mcdc-default" },
    update: governance,
    create: { id: "mcdc-default", ...governance },
  });
  await prisma.user.createMany({
    data: personas.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      privilegeLevel: u.privilegeLevel as PrivilegeLevel,
    })),
  });

  await prisma.committeeTerm.deleteMany({});
  const termIds = {} as Record<TermKey, string>;
  for (const key of ["past", "active"] as const) {
    const term = TERMS[key];
    const row = await prisma.committeeTerm.create({
      data: {
        label: term.label,
        startDate: new Date(term.startDate),
        endDate: new Date(term.endDate),
        isActive: key === "active",
      },
    });
    termIds[key] = row.id;
  }

  const imports = await importVoters(prisma, data);
  const importReports = [];
  for (const [i, result] of imports.entries()) {
    importReports.push(
      await prisma.report.create({
        data: {
          generatedById: personaId("developer"),
          ReportType: "VoterImport",
          title: `${IMPORT_YEAR} entry ${i + 1}`,
          status: "COMPLETED",
          // The newer file arrived recently; the older one a couple of months back.
          requestedAt: new Date(
            builtAt.getTime() - (i === 0 ? 60 : 5) * DAY_MS,
          ),
          completedAt: new Date(
            builtAt.getTime() - (i === 0 ? 60 : 5) * DAY_MS + 4 * 60 * 1000,
          ),
          metadata: { ...result },
        },
      }),
    );
  }

  await prisma.ltedDistrictCrosswalk.createMany({ data: data.crosswalk });

  await prisma.committeeList.createMany({
    data: data.committees.map((c) => ({
      cityTown: c.cityTown,
      legDistrict: c.legDistrict,
      electionDistrict: c.electionDistrict,
      termId: termIds[c.term],
      ltedWeight:
        c.ltedWeight === null ? null : new Prisma.Decimal(c.ltedWeight),
    })),
  });
  const committeeRows = await prisma.committeeList.findMany({
    select: {
      id: true,
      cityTown: true,
      legDistrict: true,
      electionDistrict: true,
      termId: true,
    },
  });
  const committeeId = new Map(
    committeeRows.map((c) => [`${c.termId}|${ltedKey(c)}`, c.id]),
  );
  const idFor = (term: TermKey, lted: Parameters<typeof ltedKey>[0]) => {
    const id = committeeId.get(`${termIds[term]}|${ltedKey(lted)}`);
    if (id === undefined)
      throw new Error(`No committee ${ltedKey(lted)} in ${term}`);
    return id;
  };

  await prisma.seat.createMany({
    data: data.committees.flatMap((c) =>
      Array.from({ length: MAX_SEATS }, (_, i) => ({
        committeeListId: idFor(c.term, c),
        termId: termIds[c.term],
        seatNumber: i + 1,
        isPetitioned: c.petitionedSeats.includes(i + 1),
        weight: c.ltedWeight === null ? null : new Prisma.Decimal(c.ltedWeight),
      })),
    ),
  });

  // "Imported, no history" members: no submitter and no audit rows, like a roster load.
  // Workflow states with their audit trail come from the domain functions (ticket 02).
  await prisma.committeeMembership.createMany({
    data: data.memberships.map((m) => ({
      voterRecordId: m.vrcnum,
      committeeListId: idFor(m.term, m),
      termId: termIds[m.term],
      status: "ACTIVE" as const,
      membershipType: m.membershipType,
      seatNumber: m.seatNumber,
      submittedAt: new Date(m.activatedAt),
      confirmedAt: new Date(m.activatedAt),
      activatedAt: new Date(m.activatedAt),
    })),
  });

  for (const user of personas.users) {
    for (const term of ["past", "active"] as const) {
      const rows = user.jurisdictions[term];
      if (rows.length === 0) continue;
      await prisma.userJurisdiction.createMany({
        data: rows.map((j) => ({
          userId: user.id,
          cityTown: j.cityTown,
          legDistrict: j.legDistrict,
          termId: termIds[term],
          createdById: adminId,
          createdAt: new Date(TERMS[term].startDate),
        })),
      });
    }
  }

  for (const invite of personas.invites) {
    await prisma.invite.create({
      data: {
        id: invite.id,
        email: invite.email,
        token: invite.token,
        privilegeLevel: invite.privilegeLevel as PrivilegeLevel,
        expiresAt: new Date(builtAt.getTime() + invite.expiresInDays * DAY_MS),
        createdBy: personaId(invite.createdBy),
        createdAt: new Date(
          builtAt.getTime() + (invite.expiresInDays - 30) * DAY_MS,
        ),
        jurisdictions: {
          create: invite.jurisdictions.map((j) => ({
            cityTown: j.cityTown,
            legDistrict: j.legDistrict,
            termId: termIds.active,
          })),
        },
      },
    });
  }

  const flagging = await runBoeEligibilityFlagging(prisma, {
    termId: termIds.active,
    sourceReportId: importReports[importReports.length - 1]!.id,
  });

  return { imports, flagging };
}

async function main() {
  const startedAt = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const target = resolveSyntheticTarget(serverUrl(args), args.database);
  // Anything below that builds a Prisma client from the env gets the synthetic DB, never .env's.
  process.env.POSTGRES_PRISMA_URL = target.url;

  console.log(
    `db:synthetic: building ${target.database} on ${target.host} (profile small, seed ${args.seed})`,
  );
  const data = generateDataset(args.seed);
  await recreateDatabase(target);
  migrate(target);
  console.log(
    `db:synthetic: migrated (${((Date.now() - startedAt) / 1000).toFixed(1)} s)`,
  );

  const builtAt = new Date();
  const prisma = new PrismaClient({ datasources: { db: { url: target.url } } });
  try {
    const { imports, flagging } = await load(prisma, data, builtAt);
    await prisma.$executeRawUnsafe(
      `COMMENT ON DATABASE ${quoteIdent(target.database)} IS '${markerComment({
        synthetic: true,
        generator: "vft-synthetic",
        version: data.version,
        profile: "small",
        seed: args.seed,
        builtAt: builtAt.toISOString(),
      }).replace(/'/g, "''")}'`,
    );

    const counts = {
      voters: await prisma.voterRecord.count(),
      archive: await prisma.voterRecordArchive.count(),
      committees: await prisma.committeeList.count(),
      memberships: await prisma.committeeMembership.count(),
      flags: await prisma.eligibilityFlag.count(),
    };
    console.log(
      `db:synthetic: imported ${imports.map((r) => r.recordsProcessed).join(" + ")} rows; ` +
        `${counts.voters} voters, ${counts.archive} archive rows, ${counts.committees} committees, ` +
        `${counts.memberships} memberships, ${counts.flags} eligibility flags (${flagging.newFlags} new)`,
    );
  } finally {
    await prisma.$disconnect();
  }

  console.log(
    `db:synthetic: done in ${((Date.now() - startedAt) / 1000).toFixed(1)} s. Sign in with:`,
  );
  for (const user of personas.users) {
    console.log(
      `  apps/frontend/.claude/skills/run-frontend/session.sh --db ${target.database} --user ${user.id} ${user.privilegeLevel}`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(
    `db:synthetic: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
