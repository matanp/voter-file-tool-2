import type { Page } from "@playwright/test";
import type { PrismaClient } from "@prisma/client";
import {
  calendarDateFromDb,
  formatCalendarDate,
} from "@voter-file-tool/shared-validators";

import { expect, shownName, test } from "./fixtures";

/** Any voter will do, but not one with the voter file's 1850 placeholder birth date. */
async function knownVoter(db: PrismaClient) {
  const voter = await db.voterRecord.findFirstOrThrow({
    where: { DOB: { gt: new Date("1930-01-01") }, middleInitial: { not: "" } },
    orderBy: { VRCNUM: "asc" },
  });
  return { ...voter, DOB: voter.DOB! };
}

const results = (page: Page) =>
  page.getByRole("list", { name: "Voter records" }).getByRole("button");

test("a name search finds a known voter", async ({ db, signIn }) => {
  const voter = await knownVoter(db);
  const sameName = await db.voterRecord.count({
    where: { firstName: voter.firstName, lastName: voter.lastName },
  });

  const page = await signIn("syn-leader-rochester-17");
  await page.goto("/recordsearch");
  await page.getByLabel("First name", { exact: true }).fill(voter.firstName!);
  await page.getByLabel("Last name", { exact: true }).fill(voter.lastName!);
  await page.getByRole("button", { name: "Search", exact: true }).click();

  await expect(results(page)).toHaveCount(sameName);
  await expect(
    results(page)
      .filter({ hasText: shownName(voter) })
      .first(),
  ).toBeVisible();
});

test("a date-of-birth search finds a known voter", async ({ db, signIn }) => {
  const voter = await knownVoter(db);
  const sameBirthday = await db.voterRecord.count({
    where: { DOB: voter.DOB },
  });

  const page = await signIn("syn-leader-rochester-17");
  await page.goto("/recordsearch");
  await page.getByRole("button", { name: /^Advanced search/ }).click();
  await page.getByRole("button", { name: /add filter/i }).click();
  await page.getByRole("option", { name: "Date of Birth" }).click();
  const birthDate = calendarDateFromDb(voter.DOB);
  const [year, month, day] = birthDate.split("-");
  await page.getByPlaceholder("MM/DD/YYYY").fill(`${month}/${day}/${year}`);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Search", exact: true }).click();

  await expect(results(page)).toHaveCount(sameBirthday);
  const row = results(page).filter({ hasText: shownName(voter) });
  // The searched field is shown on each result.
  await expect(row).toContainText(
    `Born ${formatCalendarDate(birthDate, "numeric")}`,
  );
});
