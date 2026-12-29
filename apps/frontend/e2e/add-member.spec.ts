import {
  expect,
  rochester17Committee,
  seatRow,
  shownName,
  test,
} from "./fixtures";

test("a Leader submits a candidate and an Admin accepts them onto the roster", async ({
  db,
  signIn,
}) => {
  // The dataset pins this committee empty.
  const committee = await rochester17Committee(db, 4);
  const candidate = await db.voterRecord.findFirstOrThrow({
    where: {
      townCode: "080",
      L_T: "17",
      electionDistrict: committee.electionDistrict,
      party: "DEM",
      latestRecordEntryNumber: 2,
      memberships: { none: {} },
    },
    orderBy: { VRCNUM: "asc" },
  });
  const seat = await db.seat.findFirstOrThrow({
    where: {
      committeeListId: committee.id,
      seatNumber: {
        notIn: (
          await db.committeeMembership.findMany({
            where: { committeeListId: committee.id, status: "ACTIVE" },
          })
        ).flatMap((member) => member.seatNumber ?? []),
      },
    },
    orderBy: { seatNumber: "asc" },
  });
  const name = shownName(candidate);

  const leader = await signIn("syn-leader-rochester-17");
  await leader.goto(`/committees?committee=${committee.id}`);
  await seatRow(leader, seat.seatNumber)
    .getByRole("button", { name: /^Submit candidate/ })
    .click();
  const drawer = leader.getByRole("dialog");
  await drawer.getByLabel("Voter ID").fill(candidate.VRCNUM);
  await drawer.getByRole("button", { name: "Search" }).click();
  await drawer.getByRole("button", { name: `Select ${name}` }).click();
  await expect(drawer.getByText("Review candidate")).toBeVisible();
  await drawer.getByRole("button", { name: "Continue" }).click();
  await expect(drawer.getByText("Membership details")).toBeVisible();
  await drawer.getByRole("button", { name: "Continue" }).click();
  await drawer.getByRole("button", { name: "Submit candidate" }).click();
  await expect(drawer).toBeHidden();
  // A submission doesn't seat anyone.
  await expect(seatRow(leader, seat.seatNumber)).toContainText("vacant");

  const admin = await signIn("syn-admin");
  await admin.goto(`/committees?committee=${committee.id}&tab=pending`);
  await admin.getByRole("button", { name: `Accept ${name}` }).click();
  await admin
    .getByLabel("Meeting", { exact: true })
    .selectOption("New meeting…");
  await admin.getByLabel("Meeting date").fill("2026-12-01");
  await admin.getByRole("button", { name: "Create meeting" }).click();
  await admin.getByRole("button", { name: "Confirm accept" }).click();
  await expect(
    admin.getByText("No pending submissions for this committee."),
  ).toBeVisible();

  await admin.getByRole("tab", { name: /^Roster/ }).click();
  await expect(seatRow(admin, seat.seatNumber)).toContainText(name);
  await leader.reload();
  await expect(seatRow(leader, seat.seatNumber)).toContainText(name);
});
