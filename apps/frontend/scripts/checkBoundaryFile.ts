/**
 * Checks a boundary file against a term and, with --apply, turns on the term's map.
 *
 * It passes when the file and the term have the same EDs under the same towns, at least 90% of
 * voters can be placed on the map, and at least 99% of those are inside the ED on their record.
 * Voter addresses are matched in memory; only counts and ED numbers are printed.
 *
 * Build the address points first (see buildAddressPoints.py). Usage (from apps/frontend):
 *   pnpm db:check-boundary-file monroe-2024-01-31.json --address-points /tmp/address-points.json
 *   [--term <termId>]                         defaults to the active term
 *   [--apply --actor-email admin@example.org] sets CommitteeTerm.boundaryFile, if the check passes
 *
 * The file is read from public/boundaries in this checkout. Before --apply, make sure the deployed
 * app serves the same one. The database is whatever POSTGRES_PRISMA_URL points at; the script prints
 * its host first. A failed check exits with 1.
 */

import * as fs from "fs";
import * as path from "path";
import { parseArgs } from "util";
import { config } from "dotenv";

config({ path: path.join(process.cwd(), ".env"), quiet: true });
config({ path: path.join(process.cwd(), "..", ".env"), quiet: true });

import { PrivilegeLevel } from "@prisma/client";
import prisma from "../src/lib/prisma";
import { parseAddressPoints } from "../src/lib/boundaries/addressPoints";
import {
  applyBoundaryFile,
  checkBoundaryFile,
  type BoundaryCheck,
} from "../src/lib/boundaries/boundaryCheck";
import {
  parseBoundaryFile,
  type BoundaryFile,
} from "../src/lib/boundaries/boundaryFile";
import { hasPrivilegeFor } from "../src/lib/utils";

const BOUNDARIES = path.join(process.cwd(), "public/boundaries");

function readJson(file: string): unknown {
  const text = fs.readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message quotes the file, which could be a voter export named by mistake.
    throw new Error(`${file} isn't valid JSON`);
  }
}

const percent = (part: number, whole: number) =>
  whole === 0 ? "none" : `${((part / whole) * 100).toFixed(2)}%`;

function databaseHost(): string {
  const url = process.env.POSTGRES_PRISMA_URL;
  if (!url) throw new Error("POSTGRES_PRISMA_URL is not set");
  const parsed = new URL(url);
  return `${parsed.hostname}${parsed.pathname}`;
}

function printCheck(
  file: BoundaryFile,
  { voters: result, problems }: BoundaryCheck,
): void {
  const { voters, placed, inside, eds } = result;
  console.log(
    `Voters placed:        ${placed} of ${voters} (${percent(placed, voters)})`,
  );
  console.log(
    `In their record's ED: ${inside} of ${placed} (${percent(inside, placed)})`,
  );
  const doubtful = eds.filter((ed) => ed.outside > ed.placed * 0.05);
  if (doubtful.length > 0) {
    console.log("EDs with more than 5% of placed voters outside:");
    for (const { code, placed, outside } of doubtful) {
      console.log(`  ${code}: ${outside} of ${placed}`);
    }
  }
  const checked = new Set(eds.map((ed) => ed.code));
  const unchecked = Object.keys(file.eds).filter(
    (code) => !checked.has(Number(code)),
  );
  if (unchecked.length > 0) {
    console.log(`EDs with no placed voters: ${unchecked.join(", ")}`);
  }
  console.log(problems.length === 0 ? "\nPASSED" : "\nFAILED");
  for (const problem of problems) console.log(`  ${problem}`);
}

async function findActor(email: string | undefined) {
  if (!email) throw new Error("--apply needs --actor-email <email>");
  const actor = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, privilegeLevel: true },
  });
  if (!actor) throw new Error(`No user with email ${email}`);
  if (!hasPrivilegeFor(actor.privilegeLevel, PrivilegeLevel.Admin)) {
    throw new Error(`${email} isn't an Admin`);
  }
  return { userId: actor.id, userRole: actor.privilegeLevel };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "address-points": { type: "string" },
      term: { type: "string" },
      apply: { type: "boolean", default: false },
      "actor-email": { type: "string" },
    },
  });
  console.log(`Database: ${databaseHost()}`);

  const [fileName, ...rest] = positionals;
  // The exact name, because it is saved on the term and the deployed app's paths are case-sensitive.
  if (
    !fileName ||
    rest.length > 0 ||
    !fs.readdirSync(BOUNDARIES).includes(fileName)
  ) {
    throw new Error(
      "Name one file in public/boundaries, such as monroe-2024-01-31.json",
    );
  }
  if (values.term === "") throw new Error("--term needs a value");
  if (!values["address-points"]) {
    throw new Error(
      "--address-points <file> is needed; see scripts/buildAddressPoints.py",
    );
  }
  const file = parseBoundaryFile(readJson(path.join(BOUNDARIES, fileName)));
  const addressPoints = parseAddressPoints(readJson(values["address-points"]));

  const term = await prisma.committeeTerm.findFirst({
    where: values.term ? { id: values.term } : { isActive: true },
    select: {
      id: true,
      label: true,
      boundaryFile: true,
      _count: { select: { committeeLists: true } },
    },
  });
  if (!term) {
    throw new Error(
      values.term ? `No term ${values.term}` : "No active term; pass --term",
    );
  }
  console.log(
    `Term:     ${term.label} (${term.id}), ${term._count.committeeLists} EDs`,
  );
  console.log(`Its map:  ${term.boundaryFile ?? "none"}`);
  console.log(`File:     ${fileName}, ${Object.keys(file.eds).length} EDs\n`);

  const input = { termId: term.id, file, addressPoints };
  if (!values.apply) {
    const check = await checkBoundaryFile(prisma, input);
    printCheck(file, check);
    console.log("\nDry run: nothing changed.");
    if (check.problems.length > 0) process.exitCode = 1;
    else
      console.log(
        "To turn the map on, rerun with --apply --actor-email <email>.",
      );
    return;
  }

  const actor = await findActor(values["actor-email"]);
  const { check, changed } = await applyBoundaryFile(prisma, {
    ...input,
    fileName,
    actor,
  });
  printCheck(file, check);
  if (changed) {
    console.log(`\n${term.label} now uses ${fileName}.`);
  } else if (check.problems.length > 0) {
    console.log("\nNothing changed.");
    process.exitCode = 1;
  } else {
    console.log(`\nNothing changed: ${term.label} already uses ${fileName}.`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
