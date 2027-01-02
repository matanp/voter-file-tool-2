import {
  expect,
  rochester17Committee,
  seatRow,
  shownName,
  test,
} from "./fixtures";

test("a Leader reports an exit and an Admin's confirmation opens the seat", async ({
  db,
  signIn,
}) => {
  // The dataset pins this committee full.
  const committee = await rochester17Committee(db, 1);
  const member = await db.committeeMembership.findFirstOrThrow({
    where: {
      committeeListId: committee.id,
      status: "ACTIVE",
      seatNumber: { not: null },
      exitReportedAt: null,
    },
    orderBy: { seatNumber: "asc" },
    include: { voterRecord: true },
  });
  const seatNumber = member.seatNumber!;
  const name = shownName(member.voterRecord);

  const leader = await signIn("syn-leader-rochester-17");
  await leader.goto(`/committees?committee=${committee.id}`);
  await expect(seatRow(leader, seatNumber)).toContainText(name);
  await leader
    .getByRole("button", { name: `Actions for seat ${seatNumber}` })
    .click();
  await leader
    .getByRole("menuitem", { name: "Report resignation or removal" })
    .click();
  const drawer = leader.getByRole("dialog");
  await drawer.getByRole("radio", { name: /^Resigned/ }).click();
  await drawer.getByLabel(/^Date resignation received/).fill("2026-12-01");
  await drawer.getByRole("radio", { name: "Email" }).click();
  await drawer.getByRole("button", { name: "Report", exact: true }).click();
  await leader
    .getByRole("button", { name: "I understand, send report" })
    .click();
  // Reported, and still in the seat.
  await expect(seatRow(leader, seatNumber)).toContainText("Exit reported");
  await expect(seatRow(leader, seatNumber)).toContainText(name);

  const admin = await signIn("syn-admin");
  await admin.goto(`/committees?committee=${committee.id}&tab=pending`);
  await admin
    .getByRole("button", { name: `Confirm resignation of ${name}` })
    .click();
  await admin
    .getByRole("alertdialog")
    .getByRole("button", { name: "Confirm resignation" })
    .click();
  await expect(
    admin.getByText(`Confirmed the resignation of ${name}.`),
  ).toBeVisible();

  await admin.getByRole("tab", { name: /^Roster/ }).click();
  await expect(seatRow(admin, seatNumber)).toContainText("vacant");
  await leader.reload();
  await expect(seatRow(leader, seatNumber)).toContainText("vacant");
});
