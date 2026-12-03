import { PrivilegeLevel } from "@prisma/client";

// jest.setup mocks ~/auth for every test; this one needs the real module so
// it can check the config ~/auth hands to NextAuth.
jest.unmock("~/auth");

type SessionCallback = (params: {
  session: Record<string, unknown>;
  user: Record<string, unknown>;
}) => unknown;

const mockNextAuth = jest.fn((_config: unknown) => ({
  handlers: {},
  signIn: jest.fn(),
  signOut: jest.fn(),
  auth: jest.fn(),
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

function sessionCallback(): SessionCallback {
  jest.isolateModules(() => {
    require("~/auth");
  });
  const config = mockNextAuth.mock.calls.at(-1)?.[0] as {
    callbacks: { session: SessionCallback };
  };
  return config.callbacks.session;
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
    const result = sessionCallback()({ session: sessionArg, user: userRow });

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
