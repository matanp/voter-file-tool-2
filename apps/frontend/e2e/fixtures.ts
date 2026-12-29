import { randomUUID } from "node:crypto";

import {
  test as base,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { PrismaClient, type VoterRecord } from "@prisma/client";

import {
  parseMarker,
  resolveSyntheticTarget,
} from "../scripts/synthetic/guard";
import { formatVoterName } from "@voter-file-tool/shared-validators";

/** Persona IDs from scripts/synthetic/personas.json. */
type PersonaId = "syn-admin" | "syn-leader-rochester-17";

type Fixtures = {
  /** Opens a page signed in as the persona, in a browser context of its own. */
  signIn: (userId: PersonaId) => Promise<Page>;
};

export const test = base.extend<Fixtures, { db: PrismaClient }>({
  db: [
    // Playwright reads a fixture's dependencies from this parameter, so it must be a pattern.
    // eslint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      const databaseUrl = process.env.POSTGRES_PRISMA_URL;
      if (!databaseUrl)
        throw new Error("set POSTGRES_PRISMA_URL to the synthetic database");
      // The suite signs people in and changes rosters, so it holds to the same limits as the build.
      const target = resolveSyntheticTarget(
        databaseUrl,
        new URL(databaseUrl).pathname.slice(1),
      );
      const db = new PrismaClient({
        datasources: { db: { url: target.url } },
      });
      try {
        const [row] = await db.$queryRaw<{ comment: string | null }[]>`
          SELECT shobj_description(oid, 'pg_database') AS comment
          FROM pg_database WHERE datname = current_database()`;
        if (!parseMarker(row?.comment))
          throw new Error(
            "the database has no marker: its build didn't finish",
          );
        await provide(db);
      } finally {
        await db.$disconnect();
      }
    },
    { scope: "worker" },
  ],

  signIn: async ({ browser, baseURL, db }, provide) => {
    const contexts: BrowserContext[] = [];
    const tokens: string[] = [];
    await provide(async (userId) => {
      const sessionToken = `synthetic-e2e-${randomUUID()}`;
      await db.session.create({
        data: {
          sessionToken,
          userId,
          expires: new Date(Date.now() + 10 * 60 * 1000),
        },
      });
      tokens.push(sessionToken);
      const context = await browser.newContext();
      contexts.push(context);
      await context.addCookies([
        { name: "authjs.session-token", value: sessionToken, url: baseURL },
      ]);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
    await db.session.deleteMany({ where: { sessionToken: { in: tokens } } });
  },
});

export { expect };

/** The voter's name as the app shows it. */
export function shownName(voter: VoterRecord): string {
  return formatVoterName(voter);
}

/** This term's committee for a ROCHESTER LD 17 ED, which the Leader persona can see. */
export async function rochester17Committee(
  db: PrismaClient,
  electionDistrict: number,
) {
  return db.committeeList.findFirstOrThrow({
    where: {
      cityTown: "ROCHESTER",
      legDistrict: 17,
      electionDistrict,
      term: { isActive: true },
    },
    select: { id: true, electionDistrict: true },
  });
}

/** The roster row of a seat, in the open committee. */
export function seatRow(page: Page, seatNumber: number): Locator {
  return page
    .getByRole("table", { name: /^Seats for / })
    .getByRole("row")
    .filter({
      has: page.getByRole("cell", { name: String(seatNumber), exact: true }),
    });
}
