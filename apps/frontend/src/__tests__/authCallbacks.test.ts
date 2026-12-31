import * as Sentry from "@sentry/nextjs";
import { PrivilegeLevel } from "@prisma/client";
import type { Invite, PrivilegedUser, User } from "@prisma/client";
import { prismaMock, rawQueryMock } from "./utils/mocks";

// jest.setup mocks ~/auth for every test; this one needs the real module so
// it can check the config ~/auth hands to NextAuth.
jest.unmock("~/auth");

type SessionCallback = (params: {
  session: Record<string, unknown>;
  user: Record<string, unknown>;
}) => unknown;

type SignInUser = {
  id: string;
  email: string;
  privilegeLevel?: PrivilegeLevel;
};

type AuthConfig = {
  callbacks: {
    session: SessionCallback;
    signIn: (params: {
      user: SignInUser;
      account: { provider: string; providerAccountId: string };
      profile: { email_verified?: unknown };
    }) => Promise<boolean | string>;
  };
  events: { createUser: (message: { user: SignInUser }) => Promise<void> };
};

const mockAuth = jest.fn();
const mockNextAuth = jest.fn((_config: unknown) => ({
  handlers: {},
  signIn: jest.fn(),
  signOut: jest.fn(),
  auth: mockAuth,
}));

jest.mock("next-auth", () => ({
  __esModule: true,
  default: (config: unknown) => mockNextAuth(config),
}));
jest.mock("next-auth/providers/google", () => ({
  __esModule: true,
  default: jest.fn(() => ({ id: "google" })),
}));
jest.mock("@auth/prisma-adapter", () => ({
  PrismaAdapter: jest.fn(() => ({})),
}));

function authConfig(): AuthConfig {
  jest.isolateModules(() => {
    require("~/auth");
  });
  return mockNextAuth.mock.calls.at(-1)?.[0] as AuthConfig;
}

// What Auth.js passes the session callback with database sessions: the
// Session row spread into `session`, and the whole User row as `user`.
const userRow = {
  id: "user-1",
  name: "Test User",
  email: "Test.User@Example.com",
  emailVerified: null,
  image: null,
  privilegeLevel: PrivilegeLevel.Admin,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-02-01T00:00:00.000Z"),
};
const sessionArg = {
  sessionToken: "secret-session-token",
  userId: "user-1",
  expires: new Date("2027-01-01T00:00:00.000Z"),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-02-01T00:00:00.000Z"),
  user: userRow,
};

describe("the session callback in ~/auth", () => {
  it("hands out the app session built from the user row, without the session token", () => {
    const result = authConfig().callbacks.session({
      session: sessionArg,
      user: userRow,
    });

    expect(JSON.stringify(result)).not.toContain("secret-session-token");
    expect(result).toEqual({
      user: {
        id: "user-1",
        name: "Test User",
        email: "test.user@example.com",
        image: null,
        privilegeLevel: PrivilegeLevel.Admin,
      },
      privilegeLevel: PrivilegeLevel.Admin,
      expires: "2027-01-01T00:00:00.000Z",
    });
  });
});

const EMAIL = "test.user@example.com";

function grant(privilegeLevel: PrivilegeLevel): PrivilegedUser {
  return { id: 1, email: EMAIL, privilegeLevel };
}

describe("the signIn callback in ~/auth, for an existing user", () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    jest.mocked(Sentry.captureException).mockClear();
    mockAuth.mockReset().mockResolvedValue(null);
    consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    // Stored as Admin, so any other grant needs an update.
    rawQueryMock("$queryRaw").mockResolvedValue([
      { id: "user-1", privilegeLevel: PrivilegeLevel.Admin },
    ]);
    prismaMock.user.findUnique.mockResolvedValue({
      ...userRow,
      email: EMAIL,
    } as User);
  });

  afterEach(() => consoleError.mockRestore());

  const signIn = (
    user: SignInUser,
    profile: { email_verified?: unknown } = { email_verified: true },
  ) =>
    authConfig().callbacks.signIn({
      user,
      account: { provider: "google", providerAccountId: "google-sub" },
      profile,
    });

  const failure = () =>
    new Error(`Can't reach the database (where: { email: "${EMAIL}" })`);

  it.each([
    [
      "the PrivilegedUser read throws",
      () => prismaMock.privilegedUser.findUnique.mockRejectedValue(failure()),
    ],
    [
      "lowering the User row to the grant throws",
      () => {
        prismaMock.privilegedUser.findUnique.mockResolvedValue(
          grant(PrivilegeLevel.Leader),
        );
        prismaMock.user.update.mockRejectedValue(failure());
      },
    ],
    [
      "resetting a User row with no grant throws",
      () => {
        prismaMock.privilegedUser.findUnique.mockResolvedValue(null);
        prismaMock.user.update.mockRejectedValue(failure());
      },
    ],
    [
      "there is no grant and the invite read throws",
      () => {
        prismaMock.privilegedUser.findUnique.mockResolvedValue(null);
        prismaMock.invite.findFirst.mockRejectedValue(failure());
      },
    ],
  ])("refuses the sign-in when %s", async (_name, arrange) => {
    arrange();

    // Auth.js lets the person in only on `true`; a string redirects them.
    expect(await signIn({ id: "user-1", email: "Test.User@Example.com" })).toBe(
      "/error?error=PrivilegeSyncFailed",
    );

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    const reported = jest.mocked(Sentry.captureException).mock
      .calls[0]?.[0] as Error;
    expect(reported.message).toContain("Can't reach the database");
    expect(`${reported.message}\n${reported.stack}`).not.toContain(EMAIL);
    // Sentry attaches console output to its events as breadcrumbs.
    for (const arg of consoleError.mock.calls.flat() as unknown[]) {
      const text = arg instanceof Error ? `${arg.message}${arg.stack}` : arg;
      expect(String(text)).not.toContain(EMAIL);
    }
  });

  it("refuses a different person while someone is signed in, before looking at their email's verification, changing nothing", async () => {
    mockAuth.mockResolvedValue({ user: { email: "someone.else@example.com" } });
    prismaMock.account.findUnique.mockResolvedValue(null);

    expect(
      await signIn(
        { id: "google-sub", email: EMAIL },
        { email_verified: false },
      ),
    ).toBe("/error?error=SignedInAsSomeoneElse");
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it.each([[false], ["false"], ["TRUE"], [1], [null], [undefined]])(
    "refuses an account that isn't connected when email_verified is %p, changing nothing",
    async (email_verified) => {
      prismaMock.account.findUnique.mockResolvedValue(null);

      expect(
        await signIn({ id: "google-sub", email: EMAIL }, { email_verified }),
      ).toBe("/error?error=GoogleEmailNotVerified");
      expect(prismaMock.user.update).not.toHaveBeenCalled();
    },
  );

  it('accepts email_verified sent as the text "true"', async () => {
    prismaMock.account.findUnique.mockResolvedValue(null);
    prismaMock.privilegedUser.findUnique.mockResolvedValue(
      grant(PrivilegeLevel.Admin),
    );

    expect(
      await signIn(
        { id: "google-sub", email: EMAIL },
        { email_verified: "true" },
      ),
    ).toBe(true);
  });

  it("lets the signed-in person sign in again, whatever the email's case", async () => {
    mockAuth.mockResolvedValue({ user: { email: EMAIL } });
    prismaMock.privilegedUser.findUnique.mockResolvedValue(
      grant(PrivilegeLevel.Admin),
    );

    expect(await signIn({ id: "user-1", email: "Test.User@Example.com" })).toBe(
      true,
    );
  });

  it("signs in at the grant's level, updating a User row that differs", async () => {
    prismaMock.privilegedUser.findUnique.mockResolvedValue(
      grant(PrivilegeLevel.Leader),
    );
    const user: SignInUser = { id: "user-1", email: EMAIL };

    expect(await signIn(user)).toBe(true);
    expect(user.privilegeLevel).toBe(PrivilegeLevel.Leader);
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { privilegeLevel: PrivilegeLevel.Leader },
    });
  });

  it("signs in without an update when the grant already matches", async () => {
    prismaMock.privilegedUser.findUnique.mockResolvedValue(
      grant(PrivilegeLevel.Admin),
    );
    const user: SignInUser = { id: "user-1", email: EMAIL };

    expect(await signIn(user)).toBe(true);
    expect(user.privilegeLevel).toBe(PrivilegeLevel.Admin);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it("refuses someone with no grant and no valid invite, and lowers their User row", async () => {
    prismaMock.privilegedUser.findUnique.mockResolvedValue(null);
    prismaMock.invite.findFirst.mockResolvedValue(null);

    expect(await signIn({ id: "user-1", email: EMAIL })).toBe(
      `/auth/access-denied?email=${encodeURIComponent(EMAIL)}`,
    );
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { privilegeLevel: PrivilegeLevel.ReadAccess },
    });
  });

  it("signs in as ReadAccess with no grant but a valid invite, to redeem it", async () => {
    prismaMock.privilegedUser.findUnique.mockResolvedValue(null);
    prismaMock.invite.findFirst.mockResolvedValue({ id: "invite-1" } as Invite);
    const user: SignInUser = { id: "user-1", email: EMAIL };

    expect(await signIn(user)).toBe(true);
    expect(user.privilegeLevel).toBe(PrivilegeLevel.ReadAccess);
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { privilegeLevel: PrivilegeLevel.ReadAccess },
    });
  });
});

describe("the createUser event in ~/auth", () => {
  it("writes no level when the grant can't be read, leaving the ReadAccess default", async () => {
    const consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    prismaMock.privilegedUser.findUnique.mockRejectedValue(new Error("down"));
    const user: SignInUser = { id: "user-1", email: EMAIL };

    await authConfig().events.createUser({ user });

    expect(prismaMock.user.update).not.toHaveBeenCalled();
    expect(user.privilegeLevel).toBeUndefined();
    consoleError.mockRestore();
  });
});
