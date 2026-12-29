/** Every petition result route is Admin-only. */
import { PrivilegeLevel } from "@prisma/client";
import { NextRequest } from "next/server";
import { GET } from "~/app/api/admin/petition-outcomes/route";
import { POST as correct } from "~/app/api/admin/petition-outcomes/correct/route";
import { POST as preview } from "~/app/api/admin/petition-outcomes/preview/route";
import { POST as record } from "~/app/api/admin/petition-outcomes/record/route";
import { POST as reopen } from "~/app/api/admin/petition-outcomes/reopen/route";
import { createMockSession } from "../../../utils/testUtils";
import { mockAuthSession, prismaMock } from "../../../utils/mocks";

const URL = "http://localhost/api/admin/petition-outcomes?committeeListId=1";
const post = () => new NextRequest(URL, { method: "POST", body: "{}" });
const routes: Array<[string, () => Promise<Response>]> = [
  ["reading", () => GET(new NextRequest(URL))],
  ["previewing", () => preview(post())],
  ["recording", () => record(post())],
  ["correcting", () => correct(post())],
  ["reopening", () => reopen(post())],
];

describe.each(routes)("%s a petition result", (_name, call) => {
  it("is refused to a Leader, with nothing read", async () => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Leader } }),
    );
    expect((await call()).status).toBe(403);
    expect(prismaMock.committeeList.findUnique).not.toHaveBeenCalled();
  });

  it("is refused when signed out", async () => {
    mockAuthSession(null);
    expect((await call()).status).toBe(401);
  });

  it("gets past the privilege check for an Admin", async () => {
    mockAuthSession(
      createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
    );
    prismaMock.committeeList.findUnique.mockResolvedValue(null);
    expect([404, 422]).toContain((await call()).status);
  });
});
