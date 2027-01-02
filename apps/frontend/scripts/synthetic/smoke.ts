/**
 * Smoke check for a database that `pnpm db:synthetic` built and an app running on it: row counts
 * against the generator, then pages loaded over HTTP, signed in as each persona.
 *
 * Usage (from apps/frontend):
 *   POSTGRES_PRISMA_URL=postgres://...localhost.../NAME_synthetic \
 *     pnpm db:synthetic:smoke [--url http://localhost:3000]
 *
 * The app must be running on the same database. It reads the HTML that the server sends and runs
 * no JavaScript, so it doesn't see what a page loads later in the browser.
 */

import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

import { PrismaClient } from "@prisma/client";

import { MAX_SEATS, generateDataset } from "./generate";
import { parseMarker, resolveSyntheticTarget } from "./guard";
import personas from "./personas.json";

type PageCheck = { path: string; shows: string[]; hides?: string[] };

const ADMINS_ONLY = "This page is for Admins";

/**
 * By persona key, in any case. `shows` is the text on the page; `hides` also covers the data sent in
 * its scripts.
 */
const PAGES: Record<string, PageCheck[]> = {
  developer: [
    { path: "/", shows: ["Dana", "Countywide ·"] },
    { path: "/admin", shows: ["2026-2028 term", "Missing committees"] },
  ],
  admin: [
    { path: "/", shows: ["Avery", "Countywide ·"] },
    {
      path: "/committees",
      shows: ["Rochester ED", "Penfield ED", "LTED weight"],
    },
    { path: "/committees/requests", shows: ["No pending requests"] },
    { path: "/admin/users", shows: ["syn.leader.penfield@example.test"] },
    { path: "/admin/eligibility-flags", shows: ["Run eligibility check"] },
  ],
  "leader-rochester-17": [
    { path: "/", shows: ["Rowan", "Rochester LD 17 ·", "Rochester ED"] },
    {
      path: "/committees",
      shows: ["Rochester ED", "LTED weight"],
      hides: ["Penfield", "LD 25", '\\"legDistrict\\":25'],
    },
  ],
  "leader-penfield": [
    { path: "/", shows: ["Parker", "Penfield ·", "Penfield ED"] },
    {
      path: "/committees",
      shows: ["Penfield ED", "LTED weight"],
      hides: ["Rochester"],
    },
  ],
  "leader-unassigned": [
    { path: "/", shows: ["Uma", "No committees to show"] },
    { path: "/committees", shows: ["No committees to show"] },
  ],
  "read-access": [
    { path: "/", shows: ["Reese", "No committee access yet"] },
    {
      path: "/recordsearch",
      shows: ["use Advanced for address"],
      hides: ["Please log in"],
    },
  ],
  "request-access": [
    { path: "/", shows: ["Riley", "No committee access yet"] },
    {
      path: "/admin/users",
      shows: [ADMINS_ONLY],
      hides: ["syn.leader.penfield@example.test"],
    },
  ],
};

const failures: string[] = [];

async function checkCounts(prisma: PrismaClient): Promise<void> {
  const [row] = await prisma.$queryRaw<{ comment: string | null }[]>`
    SELECT shobj_description(oid, 'pg_database') AS comment
    FROM pg_database WHERE datname = current_database()`;
  const marker = parseMarker(row?.comment);
  if (!marker)
    throw new Error("the database has no marker: its build didn't finish");

  const data = generateDataset(marker.seed);
  const voters = new Set(
    [...data.firstEntry, ...data.secondEntry].map((voter) => voter.VRCNUM),
  );
  const assignments = personas.users.flatMap((user) => [
    ...user.jurisdictions.active,
    ...user.jurisdictions.past,
  ]);
  // The flagging run also flags members whose district the geography table leaves unmatched.
  const flaggedMembers = await prisma.committeeMembership.findMany({
    where: {
      voterRecordId: { in: data.flaggedMembers.map((member) => member.vrcnum) },
      eligibilityFlags: { some: {} },
    },
    distinct: ["voterRecordId"],
    select: { id: true },
  });
  const counts: [name: string, actual: number, expected: number][] = [
    ["voters", await prisma.voterRecord.count(), voters.size],
    [
      "archived voter rows",
      await prisma.voterRecordArchive.count(),
      data.firstEntry.length + data.secondEntry.length,
    ],
    ["terms", await prisma.committeeTerm.count(), 2],
    ["committees", await prisma.committeeList.count(), data.committees.length],
    ["seats", await prisma.seat.count(), data.committees.length * MAX_SEATS],
    [
      "memberships",
      await prisma.committeeMembership.count(),
      data.memberships.length,
    ],
    [
      "planned members flagged",
      flaggedMembers.length,
      data.flaggedMembers.length,
    ],
    [
      "crosswalk rows",
      await prisma.ltedDistrictCrosswalk.count(),
      data.crosswalk.length,
    ],
    // The system user has no persona.
    ["users", await prisma.user.count(), personas.users.length + 1],
    [
      "Leader assignments",
      await prisma.userJurisdiction.count(),
      assignments.length,
    ],
    ["invites", await prisma.invite.count(), personas.invites.length],
  ];
  for (const [name, actual, expected] of counts) {
    if (actual !== expected)
      failures.push(`${actual} ${name}, expected ${expected}`);
  }
  console.log(
    `counts: ${counts.map(([name, actual]) => `${actual} ${name}`).join(", ")}`,
  );
}

async function waitForApp(baseUrl: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await fetch(new URL("/api/auth/session", baseUrl), {
        signal: AbortSignal.timeout(10_000),
      });
      return;
    } catch {
      if (Date.now() > deadline)
        throw new Error(`nothing answers at ${baseUrl}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/** The page's text, without what React sends in scripts. */
function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

async function checkPage(
  baseUrl: string,
  token: string,
  { path, shows, hides = [] }: PageCheck,
): Promise<string[]> {
  const response = await fetch(new URL(path, baseUrl), {
    headers: { cookie: `authjs.session-token=${token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  const html = await response.text();
  if (response.status !== 200) return [`answered ${response.status}`];

  const text = visibleText(html);
  const problems = [];
  // A page that throws while it streams still answers 200; React marks the spot with a digest.
  // Next uses the same mark for a component that is browser-only on purpose.
  const failed =
    /(?:<template[^>]* data-dgst="|\$RX\("[^"]*",")(?!BAILOUT_TO_CLIENT_SIDE_RENDERING)/;
  if (failed.test(html)) problems.push("failed while rendering");
  for (const wanted of shows) {
    if (!text.includes(wanted.toLowerCase()))
      problems.push(`doesn't show "${wanted}"`);
  }
  for (const unwanted of hides) {
    if (
      [text, html.toLowerCase()].some((sent) =>
        sent.includes(unwanted.toLowerCase()),
      )
    )
      problems.push(`shows "${unwanted}"`);
  }
  return problems;
}

async function checkPages(
  prisma: PrismaClient,
  baseUrl: string,
): Promise<void> {
  await waitForApp(baseUrl);
  for (const user of personas.users) {
    const pages = PAGES[user.key];
    if (!pages) {
      failures.push(`${user.key} has no pages to check: add some to PAGES`);
      continue;
    }
    const sessionToken = `synthetic-smoke-${randomUUID()}`;
    await prisma.session.create({
      data: {
        sessionToken,
        userId: user.id,
        expires: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    try {
      for (const page of pages) {
        const problems = await checkPage(baseUrl, sessionToken, page).catch(
          (error: unknown) => [`didn't load: ${String(error)}`],
        );
        console.log(
          `${problems.length ? "FAIL" : "ok  "} ${user.key} ${page.path}`,
        );
        failures.push(
          ...problems.map((problem) => `${user.key} ${page.path} ${problem}`),
        );
      }
    } finally {
      await prisma.session.deleteMany({ where: { sessionToken } });
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: { url: { type: "string", default: "http://localhost:3000" } },
  });
  const databaseUrl = process.env.POSTGRES_PRISMA_URL;
  if (!databaseUrl)
    throw new Error("set POSTGRES_PRISMA_URL to the synthetic database");
  // It signs people in, so it holds to the same limits as the build.
  const database = new URL(databaseUrl).pathname.slice(1);
  const target = resolveSyntheticTarget(databaseUrl, database);

  const prisma = new PrismaClient({ datasources: { db: { url: target.url } } });
  try {
    await checkCounts(prisma);
    await checkPages(prisma, values.url).catch((error: unknown) => {
      failures.push(error instanceof Error ? error.message : String(error));
    });
  } finally {
    await prisma.$disconnect();
  }
  if (failures.length > 0)
    throw new Error(`failed\n- ${failures.join("\n- ")}`);
  console.log("db:synthetic:smoke: passed");
}

main().catch((error: unknown) => {
  console.error(
    `db:synthetic:smoke: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
