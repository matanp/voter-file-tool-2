import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { mockDeep } from "jest-mock-extended";
import { seedLocalAdmin } from "../../../prisma/seedLocalAdmin";

describe("seedLocalAdmin", () => {
  it.each([
    {},
    { SEED_LOCAL_ADMIN: "" },
    { SEED_LOCAL_ADMIN: "0" },
    { SEED_LOCAL_ADMIN: "true" },
  ])("writes nothing unless SEED_LOCAL_ADMIN is 1 (%j)", async (env) => {
    const prisma = mockDeep<PrismaClient>();

    await expect(seedLocalAdmin(prisma, env)).resolves.toBe(false);

    expect(prisma.user.upsert).not.toHaveBeenCalled();
    expect(prisma.userJurisdiction.deleteMany).not.toHaveBeenCalled();
  });

  it("upserts the fixed Admin with no jurisdictions when SEED_LOCAL_ADMIN=1", async () => {
    const prisma = mockDeep<PrismaClient>();

    await expect(
      seedLocalAdmin(prisma, { SEED_LOCAL_ADMIN: "1" }),
    ).resolves.toBe(true);

    const fields = {
      email: "local-admin@example.invalid",
      name: "Local Admin",
      privilegeLevel: PrivilegeLevel.Admin,
    };
    expect(prisma.user.upsert).toHaveBeenCalledWith({
      where: { id: "local-admin" },
      update: fields,
      create: { id: "local-admin", ...fields },
    });
    expect(prisma.userJurisdiction.deleteMany).toHaveBeenCalledWith({
      where: { userId: "local-admin" },
    });
  });

  it("makes the same writes on every run, so re-seeding is safe", async () => {
    const prisma = mockDeep<PrismaClient>();
    const env = { SEED_LOCAL_ADMIN: "1" };

    await seedLocalAdmin(prisma, env);
    await seedLocalAdmin(prisma, env);

    expect(prisma.user.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.user.upsert.mock.calls[1]).toEqual(
      prisma.user.upsert.mock.calls[0],
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});
