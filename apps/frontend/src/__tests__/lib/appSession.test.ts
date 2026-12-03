import { PrivilegeLevel } from "@prisma/client";
import { toAppSession } from "~/lib/appSession";

// Rows shaped like the ones Auth.js hands the session callback with database
// sessions: the whole User row, and the whole Session row.
const userRow = {
  id: "user-1",
  name: "Test User",
  email: "Test.User@Example.com",
  emailVerified: new Date("2026-01-01T00:00:00.000Z"),
  image: "https://example.com/avatar.png",
  privilegeLevel: PrivilegeLevel.Leader,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-02-01T00:00:00.000Z"),
};
const sessionRow = {
  sessionToken: "secret-session-token",
  userId: "user-1",
  expires: new Date("2027-01-01T00:00:00.000Z"),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-02-01T00:00:00.000Z"),
};

describe("toAppSession", () => {
  const session = toAppSession({
    user: userRow,
    expires: sessionRow.expires,
  });

  it("keeps the session token and row metadata out of the session", () => {
    const json = JSON.stringify(session);

    expect(json).not.toContain("secret-session-token");
    expect(session).not.toHaveProperty("sessionToken");
    expect(session).not.toHaveProperty("userId");
    expect(session).not.toHaveProperty("createdAt");
    expect(session).not.toHaveProperty("updatedAt");
    expect(session.user).not.toHaveProperty("emailVerified");
    expect(session.user).not.toHaveProperty("createdAt");
    expect(session.user).not.toHaveProperty("updatedAt");
  });

  it("keeps the fields the app reads", () => {
    expect(session).toEqual({
      user: {
        id: "user-1",
        name: "Test User",
        email: "test.user@example.com",
        image: "https://example.com/avatar.png",
        privilegeLevel: PrivilegeLevel.Leader,
      },
      privilegeLevel: PrivilegeLevel.Leader,
      expires: "2027-01-01T00:00:00.000Z",
    });
  });

  it("gives expires as an ISO string whether it gets a Date or a string", () => {
    expect(
      toAppSession({ user: userRow, expires: "2027-01-01T00:00:00.000Z" })
        .expires,
    ).toBe("2027-01-01T00:00:00.000Z");
  });

  it("fills missing optional user fields with null", () => {
    const bare = toAppSession({
      user: { id: "user-2", privilegeLevel: PrivilegeLevel.ReadAccess },
      expires: sessionRow.expires,
    });

    expect(bare.user).toEqual({
      id: "user-2",
      name: null,
      email: null,
      image: null,
      privilegeLevel: PrivilegeLevel.ReadAccess,
    });
  });
});
