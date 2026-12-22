/**
 * failLostReports runs on page loads, so a problem in it must not break them.
 * What it marks is tested in lostReports.pg.integration.test.ts.
 */
import * as Sentry from "@sentry/nextjs";
import { failLostReports } from "~/lib/lostReports";
import { prismaMock } from "../utils/mocks";

it("reports its own failure to Sentry and doesn't throw", async () => {
  const logged = jest
    .spyOn(console, "error")
    .mockImplementation(() => undefined);
  const error = new Error("db down");
  prismaMock.report.findMany.mockRejectedValue(error);

  await expect(failLostReports("user-1")).resolves.toBeUndefined();

  expect(Sentry.captureException).toHaveBeenCalledWith(error, {
    tags: { check: "lost-reports" },
  });
  logged.mockRestore();
});
