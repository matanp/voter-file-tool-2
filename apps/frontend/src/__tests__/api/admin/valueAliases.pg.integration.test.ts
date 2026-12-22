/**
 * City aliases against a real database: the rules on what can be grouped, and
 * what record search returns before, during and after a grouping. Auth is
 * mocked; everything below the session is real.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import { NextRequest } from "next/server";
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import type * as SearchRoute from "~/app/api/fetchFilteredData/route";
import type * as AliasesRoute from "~/app/api/admin/valueAliases/route";
import type * as AliasRoute from "~/app/api/admin/valueAliases/[id]/route";

const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: () => mockAuth() as unknown }));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ADMIN = "pg-va-admin";
const SHORT = "W HENRIETTA";
const FULL = "WEST HENRIETTA";
const DOTTED = "W. HENRIETTA";
const OTHER = "WEBSTER";
const CITIES = [SHORT, FULL, DOTTED, OTHER];

const searchSchema = z.object({
  data: z.array(z.object({ city: z.string() }).passthrough()),
  totalRecords: z.number(),
});

describePg("value aliases (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let search: typeof SearchRoute;
  let aliases: typeof AliasesRoute;
  let aliasById: typeof AliasRoute;

  const signInAs = (privilegeLevel: PrivilegeLevel) =>
    mockAuth.mockResolvedValue({
      user: { id: ADMIN, email: `${ADMIN}@example.org`, privilegeLevel },
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    });

  const post = (path: string, body: unknown) =>
    new NextRequest(`http://localhost${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });

  const group = (variant: string, preferred: string, field = "city") =>
    aliases.POST(
      post("/api/admin/valueAliases", { field, variant, preferred }),
    );

  const separate = (id: number | string) =>
    aliasById.DELETE(
      new NextRequest(`http://localhost/api/admin/valueAliases/${id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: String(id) }) },
    );

  const citiesFound = async (city: string) => {
    const response = await search.POST(
      post("/api/fetchFilteredData", {
        searchQuery: [{ field: "city", values: [city] }],
        pageSize: 10,
        page: 1,
      }),
    );
    expect(response.status).toBe(200);
    const { data, totalRecords } = searchSchema.parse(await response.json());
    expect(totalRecords).toBe(data.length);
    return data.map((record) => record.city).sort();
  };

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    search = await import("~/app/api/fetchFilteredData/route");
    aliases = await import("~/app/api/admin/valueAliases/route");
    aliasById = await import("~/app/api/admin/valueAliases/[id]/route");

    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "AuditLog", "VoterRecord", "DropdownLists", "User" CASCADE`,
    );
    await prisma.user.create({
      data: {
        id: ADMIN,
        email: `${ADMIN}@example.org`,
        privilegeLevel: PrivilegeLevel.Admin,
      },
    });
    await prisma.voterRecord.createMany({
      data: CITIES.map((city, index) => ({
        VRCNUM: `PGVA${index}`,
        city,
        latestRecordEntryYear: 2026,
        latestRecordEntryNumber: index,
      })),
    });
    await prisma.dropdownLists.create({
      data: {
        city: CITIES,
        zipCode: [],
        street: [],
        countyLegDistrict: [],
        stateAssmblyDistrict: [],
        stateSenateDistrict: [],
        congressionalDistrict: [],
        townCode: [],
        electionDistrict: [],
        party: [],
      },
    });
  });

  beforeEach(async () => {
    await prisma.voterValueAlias.deleteMany();
    signInAs(PrivilegeLevel.Admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("finds both spellings while grouped, and only the exact one otherwise", async () => {
    expect(await citiesFound(FULL)).toEqual([FULL]);

    const response = await group(SHORT, FULL);
    expect(response.status).toBe(201);
    const { id } = z.object({ id: z.number() }).parse(await response.json());
    expect(await citiesFound(FULL)).toEqual([SHORT, FULL]);
    expect(await citiesFound(SHORT)).toEqual([SHORT, FULL]);
    expect(await citiesFound(OTHER)).toEqual([OTHER]);

    expect((await separate(id)).status).toBe(200);
    expect(await citiesFound(FULL)).toEqual([FULL]);
    expect(await citiesFound(SHORT)).toEqual([SHORT]);

    const audit = await prisma.auditLog.findMany({
      where: { entityType: "VoterValueAlias", entityId: String(id) },
      orderBy: { timestamp: "asc" },
    });
    expect(audit.map((row) => row.action)).toEqual([
      "VALUE_ALIAS_CREATED",
      "VALUE_ALIAS_DELETED",
    ]);
  });

  it("rejects self-aliases, duplicates, chains and unknown values", async () => {
    expect((await group(SHORT, SHORT)).status).toBe(400);
    expect((await group("NOWHERE", FULL)).status).toBe(400);
    expect((await group(SHORT, FULL, "street")).status).toBe(422);

    expect((await group(SHORT, FULL)).status).toBe(201);
    expect((await group(SHORT, FULL)).status).toBe(409);
    expect((await group(SHORT, OTHER)).status).toBe(409);
    expect((await group(DOTTED, SHORT)).status).toBe(409);
    expect((await group(FULL, OTHER)).status).toBe(409);
    expect(await prisma.voterValueAlias.count()).toBe(1);

    expect((await group(DOTTED, FULL)).status).toBe(201);
    expect(await citiesFound(DOTTED)).toHaveLength(3);
  });

  it("lets only one of two simultaneous adds through when they would chain", async () => {
    const responses = await Promise.all([
      group(DOTTED, SHORT),
      group(SHORT, FULL),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("refuses everyone below Admin", async () => {
    const { id } = await prisma.voterValueAlias.create({
      data: { field: "city", variant: SHORT, preferred: FULL },
    });
    for (const level of [
      PrivilegeLevel.Leader,
      PrivilegeLevel.RequestAccess,
      PrivilegeLevel.ReadAccess,
    ]) {
      signInAs(level);
      expect((await group(DOTTED, FULL)).status).toBe(403);
      expect((await separate(id)).status).toBe(403);
    }
    expect(await prisma.voterValueAlias.count()).toBe(1);
  });

  it("refuses a signed-out request", async () => {
    const { id } = await prisma.voterValueAlias.create({
      data: { field: "city", variant: SHORT, preferred: FULL },
    });
    mockAuth.mockResolvedValue(null);
    expect((await group(DOTTED, FULL)).status).toBe(401);
    expect((await separate(id)).status).toBe(401);
    expect(await prisma.voterValueAlias.count()).toBe(1);
  });

  it("answers a missing or malformed id without a server error", async () => {
    expect((await separate(999999)).status).toBe(404);
    expect((await separate("abc")).status).toBe(400);
  });
});
