import { PrivilegeLevel, type PrismaClient } from "@prisma/client";

/**
 * A fixed, obviously fake Admin for machines with no Google sign-in: persona
 * runs (`reset-ust-db.sh`, which writes the same row in SQL) and local copies of
 * prod, where a local route or `session.sh` signs in as it. The `.invalid`
 * domain can never receive mail, and there is no PrivilegedUser row, so OAuth
 * can never grant this identity anything.
 */
export const LOCAL_ADMIN = {
  id: "local-admin",
  email: "local-admin@example.invalid",
  name: "Local Admin",
} as const;

/** Set to `1` to make `prisma db seed` add LOCAL_ADMIN. Never set it in a deployed environment. */
export const SEED_LOCAL_ADMIN_FLAG = "SEED_LOCAL_ADMIN";

type SeedClient = Pick<PrismaClient, "user" | "userJurisdiction">;

/**
 * Upserts LOCAL_ADMIN as an Admin with no jurisdictions when the flag is `1`;
 * otherwise does nothing. Safe to re-run, including on a restored prod copy.
 * Returns whether it seeded.
 */
export async function seedLocalAdmin(
  prisma: SeedClient,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (env[SEED_LOCAL_ADMIN_FLAG] !== "1") return false;

  const fields = {
    email: LOCAL_ADMIN.email,
    name: LOCAL_ADMIN.name,
    privilegeLevel: PrivilegeLevel.Admin,
  };
  await prisma.user.upsert({
    where: { id: LOCAL_ADMIN.id },
    update: fields,
    create: { id: LOCAL_ADMIN.id, ...fields },
  });
  await prisma.userJurisdiction.deleteMany({
    where: { userId: LOCAL_ADMIN.id },
  });
  return true;
}
