/**
 * Signing in with Google while someone else is signed in must not attach the
 * second person's Google account to the first person's user. Auth.js does the
 * linking, so this runs the real next-auth and adapter; only Google is faked.
 * It also checks who may sign in, that a new Google account needs a verified email, and what a revoke or a changed grant does to a live session.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import type * as AuthModule from "~/auth";
import type * as AuthAdapterModule from "~/lib/authAdapter";
import type * as PrivilegeGrant from "~/lib/privilegeGrant";

let mockCookie = "";
jest.mock("next/headers", () => ({
  headers: () => Promise.resolve(new Headers({ cookie: mockCookie })),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const ORIGIN = "http://localhost:3000";
const HOME = `${ORIGIN}/`;
const CLIENT_ID = "test-client";
const ADMIN = { sub: "g-admin", email: "admin@pg-link.test" };
const INVITEE = { sub: "g-invitee", email: "invitee@pg-link.test" };
/** `emailVerified` is what Google sends as `email_verified`: true unless set, left out when null. */
type GooglePerson = typeof ADMIN & { emailVerified?: boolean | null };

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function idToken(person: GooglePerson, nonce: string | null): string {
  const { emailVerified = true } = person;
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "RS256", kid: "test" })}.${encode({
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    iat: now,
    exp: now + 3600,
    sub: person.sub,
    email: person.email,
    ...(emailVerified === null ? {} : { email_verified: emailVerified }),
    name: "Test Person",
    ...(nonce ? { nonce } : {}),
  })}`;
  const signature = sign("RSA-SHA256", Buffer.from(body), privateKey);
  return `${body}.${signature.toString("base64url")}`;
}

let googleReply: { person: GooglePerson; nonce: string | null } = {
  person: ADMIN,
  nonce: null,
};

function fakeGoogle(input: RequestInfo | URL): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  if (url.includes("openid-configuration")) {
    return Promise.resolve(
      Response.json({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        id_token_signing_alg_values_supported: ["RS256"],
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
      }),
    );
  }
  if (url.includes("/token")) {
    return Promise.resolve(
      Response.json({
        access_token: "test",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid email profile",
        id_token: idToken(googleReply.person, googleReply.nonce),
      }),
    );
  }
  if (url.includes("/certs")) {
    const jwk = publicKey.export({ format: "jwk" });
    return Promise.resolve(
      Response.json({
        keys: [{ ...jwk, kid: "test", alg: "RS256", use: "sig" }],
      }),
    );
  }
  return Promise.reject(new Error(`Unexpected request to ${url}`));
}

describePg("Google sign-in and live sessions (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let handlers: typeof AuthModule.handlers;
  let authAdapter: typeof AuthAdapterModule.authAdapter;
  let revokeAccess: typeof PrivilegeGrant.revokeAccess;
  let setPrivilegeGrant: typeof PrivilegeGrant.setPrivilegeGrant;
  let consoleError: jest.SpyInstance;
  const realFetch = globalThis.fetch;
  const realEnv = { ...process.env };

  /** One browser: a cookie jar. */
  class Browser {
    private jar = new Map<string, string>();
    lastSessionCookie = "";
    /** Hides the cookie from the signIn callback's session read, but not from Auth.js. */
    hideSessionFromCallback = false;

    private async request(
      method: "GET" | "POST",
      path: string,
      form?: Record<string, string>,
    ): Promise<Response> {
      const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      mockCookie = this.hideSessionFromCallback ? "" : cookie;
      const response = await handlers[method](
        new NextRequest(`${ORIGIN}/api/auth/${path}`, {
          method,
          headers: {
            cookie,
            ...(form && {
              "content-type": "application/x-www-form-urlencoded",
            }),
          },
          body: form && new URLSearchParams(form).toString(),
        }),
      );
      for (const line of response.headers.getSetCookie()) {
        const pair = line.split(";")[0] ?? "";
        const name = pair.slice(0, pair.indexOf("="));
        const value = pair.slice(pair.indexOf("=") + 1);
        if (name === "authjs.session-token") this.lastSessionCookie = line;
        if (value) this.jar.set(name, value);
        else this.jar.delete(name);
      }
      return response;
    }

    private async csrfToken(): Promise<string> {
      const response = await this.request("GET", "csrf");
      return ((await response.json()) as { csrfToken: string }).csrfToken;
    }

    /** Signs in with Google as `person`; returns the URL the browser lands on. */
    async signIn(person: GooglePerson): Promise<string | null> {
      const start = await this.request("POST", "signin/google", {
        csrfToken: await this.csrfToken(),
        callbackUrl: HOME,
      });
      const google = new URL(start.headers.get("location") ?? "");
      expect(google.host).toBe("accounts.google.com");
      googleReply = { person, nonce: google.searchParams.get("nonce") };
      const query = new URLSearchParams({ code: "test-code" });
      const state = google.searchParams.get("state");
      if (state) query.set("state", state);
      const back = await this.request("GET", `callback/google?${query.toString()}`);
      return back.headers.get("location");
    }

    async signOut(): Promise<void> {
      const csrfToken = await this.csrfToken();
      await this.request("POST", "signout", { csrfToken, callbackUrl: HOME });
    }

    async user(): Promise<
      { email: string; privilegeLevel: PrivilegeLevel } | undefined
    > {
      const response = await this.request("GET", "session");
      const session = (await response.json()) as {
        user?: { email: string; privilegeLevel: PrivilegeLevel };
      } | null;
      return session?.user;
    }

    async email(): Promise<string | undefined> {
      return (await this.user())?.email;
    }
  }

  const accountOwner = async (person: GooglePerson) => {
    const account = await prisma.account.findFirst({
      where: { providerAccountId: person.sub },
      include: { user: true },
    });
    return account?.user.email ?? null;
  };

  beforeAll(async () => {
    Object.assign(process.env, {
      AUTH_SECRET: "test-secret",
      AUTH_GOOGLE_ID: CLIENT_ID,
      AUTH_GOOGLE_SECRET: "test-secret",
      AUTH_URL: ORIGIN,
    });
    globalThis.fetch = fakeGoogle;
    prisma = (await import("~/lib/prisma")).default;
    ({ handlers } = await import("~/auth"));
    ({ authAdapter } = await import("~/lib/authAdapter"));
    ({ revokeAccess, setPrivilegeGrant } = await import("~/lib/privilegeGrant"));
  });

  beforeEach(async () => {
    // Auth.js logs every refused sign-in.
    consoleError = jest
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "PrivilegedUser", "User", "Invite" CASCADE`,
    );
    await prisma.privilegedUser.createMany({
      data: [
        { email: ADMIN.email, privilegeLevel: PrivilegeLevel.Admin },
        { email: INVITEE.email, privilegeLevel: PrivilegeLevel.Leader },
      ],
    });
  });

  afterEach(() => consoleError.mockRestore());

  afterAll(async () => {
    globalThis.fetch = realFetch;
    process.env = realEnv;
    if (prisma) await prisma.$disconnect();
  });

  it("refuses a second person who has no user yet, and lets them in once the first signs out", async () => {
    const browser = new Browser();
    expect(await browser.signIn(ADMIN)).toBe(HOME);

    expect(await browser.signIn(INVITEE)).toContain(
      "/error?error=SignedInAsSomeoneElse",
    );
    expect(await accountOwner(INVITEE)).toBeNull();
    expect(await browser.email()).toBe(ADMIN.email);

    await browser.signOut();
    expect(await browser.signIn(INVITEE)).toBe(HOME);
    expect(await accountOwner(INVITEE)).toBe(INVITEE.email);
    expect(await browser.email()).toBe(INVITEE.email);
  });

  it("refuses a second person who already has their own user", async () => {
    expect(await new Browser().signIn(INVITEE)).toBe(HOME);
    const browser = new Browser();
    expect(await browser.signIn(ADMIN)).toBe(HOME);

    expect(await browser.signIn(INVITEE)).toContain(
      "/error?error=SignedInAsSomeoneElse",
    );
    expect(await browser.email()).toBe(ADMIN.email);
  });

  it("lets the same person sign in again over their own session", async () => {
    const browser = new Browser();
    expect(await browser.signIn(ADMIN)).toBe(HOME);

    expect(await browser.signIn(ADMIN)).toBe(HOME);
    expect(await browser.email()).toBe(ADMIN.email);
  });

  it("can't link the second account even when the callback sees no session", async () => {
    const browser = new Browser();
    expect(await browser.signIn(ADMIN)).toBe(HOME);
    browser.hideSessionFromCallback = true;

    const landed = await browser.signIn(INVITEE);

    expect(landed).toContain("/error?error=");
    expect(landed).not.toContain("SignedInAsSomeoneElse");
    expect(await accountOwner(INVITEE)).toBeNull();
  });

  describe.each([
    ["false", false],
    ["missing", null],
  ])("when Google's email_verified is %s", (_name, emailVerified) => {
    const unverified = (person: GooglePerson) => ({ ...person, emailVerified });
    const STRANGER = { sub: "g-stranger", email: "stranger@pg-link.test" };

    const expectRefused = async (person: GooglePerson) => {
      const browser = new Browser();
      expect(await browser.signIn(unverified(person))).toContain(
        "/error?error=GoogleEmailNotVerified",
      );
      expect(await browser.user()).toBeUndefined();
      expect(await prisma.user.count()).toBe(0);
      expect(await prisma.account.count()).toBe(0);
      expect(await prisma.session.count()).toBe(0);
    };

    it("refuses an address with a grant, and the real person can still sign in", async () => {
      await expectRefused({ ...INVITEE, sub: "g-impostor" });

      expect(await new Browser().signIn(INVITEE)).toBe(HOME);
      expect(await accountOwner(INVITEE)).toBe(INVITEE.email);
    });

    it("refuses an address with an open invite", async () => {
      await prisma.invite.create({
        data: {
          email: STRANGER.email,
          token: "open",
          privilegeLevel: PrivilegeLevel.Admin,
          expiresAt: new Date(Date.now() + 86_400_000),
          createdBy: "admin",
        },
      });
      await expectRefused(STRANGER);
    });

    it("refuses an address with no access the same way", () =>
      expectRefused(STRANGER));

    it("still signs in a Google account that is already connected", async () => {
      expect(await new Browser().signIn(INVITEE)).toBe(HOME);

      const browser = new Browser();
      expect(await browser.signIn(unverified(INVITEE))).toBe(HOME);
      expect(await browser.email()).toBe(INVITEE.email);
    });

    it("refuses a different Google account with a connected person's address, leaving their level alone", async () => {
      expect(await new Browser().signIn(INVITEE)).toBe(HOME);
      // Out of step with the grant, so a sign-in that got further would write a level.
      await prisma.user.update({
        where: { email: INVITEE.email },
        data: { privilegeLevel: PrivilegeLevel.ReadAccess },
      });

      const impostor = { ...INVITEE, sub: "g-impostor" };
      expect(await new Browser().signIn(unverified(impostor))).toContain(
        "/error?error=GoogleEmailNotVerified",
      );
      expect(await accountOwner(impostor)).toBeNull();
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: INVITEE.email },
      });
      expect(user.privilegeLevel).toBe(PrivilegeLevel.ReadAccess);
    });
  });

  const userId = async (person: GooglePerson) =>
    (await prisma.user.findUniqueOrThrow({ where: { email: person.email } }))
      .id;

  it("a revoke signs them out, and keeps them out until they have a new invite", async () => {
    const admin = new Browser();
    const browser = new Browser();
    await admin.signIn(ADMIN);
    await browser.signIn(INVITEE);

    await revokeAccess(await userId(ADMIN), await userId(INVITEE));

    expect(await browser.user()).toBeUndefined();
    expect(await browser.signIn(INVITEE)).toContain("/auth/access-denied");
    expect(await browser.user()).toBeUndefined();
    expect(await admin.email()).toBe(ADMIN.email);

    const invite = await prisma.invite.create({
      data: {
        email: INVITEE.email,
        token: "again",
        privilegeLevel: PrivilegeLevel.Leader,
        expiresAt: new Date(Date.now() - 1000),
        createdBy: await userId(ADMIN),
      },
    });
    expect(await browser.signIn(INVITEE)).toContain("/auth/access-denied");

    await prisma.invite.update({
      where: { id: invite.id },
      data: { expiresAt: new Date(Date.now() + 86_400_000) },
    });
    expect(await browser.signIn(INVITEE)).toBe(HOME);
    // Nothing from the invite until they redeem it.
    expect((await browser.user())?.privilegeLevel).toBe(
      PrivilegeLevel.ReadAccess,
    );
  });

  it("a lowered grant shows on the next session read", async () => {
    const browser = new Browser();
    await browser.signIn(ADMIN);
    expect((await browser.user())?.privilegeLevel).toBe(PrivilegeLevel.Admin);

    const id = await userId(ADMIN);
    await prisma.$transaction((tx) =>
      setPrivilegeGrant(tx, {
        authority: PrivilegeLevel.Developer,
        userId: id,
        email: ADMIN.email,
        privilegeLevel: PrivilegeLevel.Leader,
      }),
    );
    expect((await browser.user())?.privilegeLevel).toBe(PrivilegeLevel.Leader);
  });

  it("a revoke that lands in the middle of a sign-in still keeps them out", async () => {
    await new Browser().signIn(ADMIN);
    await new Browser().signIn(INVITEE);
    const createSession = authAdapter.createSession!;
    const spy = jest
      .spyOn(authAdapter, "createSession")
      .mockImplementationOnce(async (session) => {
        await revokeAccess(await userId(ADMIN), await userId(INVITEE));
        return createSession(session);
      });
    const browser = new Browser();

    expect(await browser.signIn(INVITEE)).toContain("/error");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(await browser.user()).toBeUndefined();
    expect(
      await prisma.session.count({ where: { userId: await userId(INVITEE) } }),
    ).toBe(0);
  });

  it("a sign-in that starts before a revoke commits can't write the old level back", async () => {
    await new Browser().signIn(INVITEE);
    const id = await userId(INVITEE);
    // Out of step with the grant, so the sign-in has a level to write.
    await prisma.user.update({
      where: { id },
      data: { privilegeLevel: PrivilegeLevel.ReadAccess },
    });
    let signingIn: Promise<string | null> | undefined;

    await prisma.$transaction(async (tx) => {
      await setPrivilegeGrant(tx, {
        authority: PrivilegeLevel.Admin,
        userId: id,
        email: INVITEE.email,
        privilegeLevel: null,
      });
      signingIn = new Browser().signIn(INVITEE);
      // Long enough for it to reach the lock and wait there.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(await signingIn).toContain("/auth/access-denied");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id } })).privilegeLevel,
    ).toBe(PrivilegeLevel.ReadAccess);
  });

  /** Moves every session's last extension back, and optionally sets when it ends. */
  const ageSessions = (hours: number, endsInDays = 6) =>
    prisma.$executeRaw`UPDATE "Session" SET
      "updatedAt" = (NOW() AT TIME ZONE 'UTC') - ${hours} * INTERVAL '1 hour',
      "expires" = (NOW() AT TIME ZONE 'UTC') + ${endsInDays} * INTERVAL '1 day'`;

  it("an invitee who never redeemed is signed out once their invite is withdrawn", async () => {
    await prisma.privilegedUser.delete({ where: { email: INVITEE.email } });
    const invite = await prisma.invite.create({
      data: {
        email: INVITEE.email,
        token: "unredeemed",
        privilegeLevel: PrivilegeLevel.RequestAccess,
        expiresAt: new Date(Date.now() + 86_400_000),
        createdBy: "admin",
      },
    });
    const browser = new Browser();
    expect(await browser.signIn(INVITEE)).toBe(HOME);
    await ageSessions(2);
    expect(await browser.email()).toBe(INVITEE.email);

    await prisma.invite.update({
      where: { id: invite.id },
      data: { deleted: true },
    });
    await ageSessions(2);
    expect(await browser.email()).toBeUndefined();
    expect(await prisma.session.count()).toBe(0);
  });

  it("holds a session given 30 days to the 7-day limit", async () => {
    const browser = new Browser();
    await browser.signIn(ADMIN);
    await ageSessions(2, 30);
    expect(await browser.email()).toBe(ADMIN.email);
    const { expires } = await prisma.session.findFirstOrThrow();
    expect((expires.getTime() - Date.now()) / 86_400_000).toBeCloseTo(7, 1);

    await ageSessions(7 * 24 + 1, 20);
    expect(await browser.email()).toBeUndefined();
  });

  it("the cookie outlasts the session row, and signing out clears it", async () => {
    const browser = new Browser();
    await browser.signIn(ADMIN);
    expect(browser.lastSessionCookie).toContain(`Max-Age=${400 * 86_400}`);
    expect(browser.lastSessionCookie).toContain("HttpOnly");
    expect(browser.lastSessionCookie).toMatch(/SameSite=lax/i);

    await browser.signOut();
    expect(browser.lastSessionCookie).toContain("Max-Age=0");
    expect(await browser.user()).toBeUndefined();
  });

  it("a session lasts 7 days from the last visit", async () => {
    const DAY = 86_400_000;
    const daysLeft = async () =>
      ((await prisma.session.findFirstOrThrow()).expires.getTime() -
        Date.now()) /
      DAY;
    const browser = new Browser();
    await browser.signIn(ADMIN);
    expect(await daysLeft()).toBeCloseTo(7, 1);

    await prisma.session.updateMany({
      data: { expires: new Date(Date.now() + DAY) },
    });
    expect(await browser.email()).toBe(ADMIN.email);
    expect(await daysLeft()).toBeCloseTo(7, 1);

    await prisma.session.updateMany({
      data: { expires: new Date(Date.now() - 1000) },
    });
    expect(await browser.email()).toBeUndefined();
  });
});
