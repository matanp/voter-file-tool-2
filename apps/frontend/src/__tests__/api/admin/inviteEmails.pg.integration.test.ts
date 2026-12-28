/**
 * PostgreSQL-backed checks of emailing invites through the routes: the invite and
 * its queued email are saved together, a failed send doesn't fail the invite, and
 * only an Admin can resend.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import { EmailStatus, PrivilegeLevel, type PrismaClient } from "@prisma/client";
import { after, type NextRequest } from "next/server";
import type * as NextServer from "next/server";
import type * as InvitesRoute from "~/app/api/admin/invites/route";
import type * as ResendRoute from "~/app/api/admin/invites/[id]/resend/route";
import type * as CreateMailer from "~/lib/mailer/createMailer";
import type { Mailer } from "~/lib/mailer/createMailer";
import type * as PrismaModule from "~/lib/prisma";

const mockAuth = jest.fn();
jest.mock("~/auth", () => ({ auth: (): unknown => mockAuth() }));
jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));
// The real `after` works only inside a request that Next.js is handling.
jest.mock("next/server", () => ({
  ...jest.requireActual<typeof NextServer>("next/server"),
  after: jest.fn(),
}));
const mockSendEmail = jest.fn();
jest.mock("~/lib/appMailer", () => ({
  mailer: jest
    .requireActual<typeof CreateMailer>("~/lib/mailer/createMailer")
    .createMailer({
      prisma: jest.requireActual<typeof PrismaModule>("~/lib/prisma").default,
      enabled: true,
      allowedTo: "*",
      appUrl: "https://app.test",
      timeZone: "America/New_York",
      sendEmail: (...args: unknown[]): never => mockSendEmail(...args) as never,
    }),
}));

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const TO = "invitee@pg-ie.test";
const ACCEPTED = { data: { id: "msg-1" }, error: null };
const REFUSED = {
  data: null,
  error: { name: "validation_error", statusCode: 422, message: "Bad address." },
};

type Created = {
  invite: { id: string };
  emailState: { status: EmailStatus; errorMessage: string | null };
};

describePg("emailing invites (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let invites: typeof InvitesRoute;
  let resendRoute: typeof ResendRoute;
  let mailer: Mailer;

  const signInAs = (privilegeLevel: PrivilegeLevel) =>
    mockAuth.mockResolvedValue({
      user: {
        id: "pg-ie-me",
        name: "Pat Admin",
        email: "pat@pg-ie.test",
        privilegeLevel,
      },
    });
  const request = (body?: unknown) =>
    ({
      method: "POST",
      url: "http://localhost/api/admin/invites",
      json: () => Promise.resolve(body),
    }) as unknown as NextRequest;
  const create = () =>
    invites.POST(request({ email: TO, privilegeLevel: "ReadAccess" }));
  const createdBody = async () => (await (await create()).json()) as Created;
  const listedStates = async () => {
    const body = (await (await invites.GET(request())).json()) as {
      invites: { emailState: { status: EmailStatus } }[];
    };
    return body.invites.map(({ emailState }) => emailState.status);
  };
  const resend = (id: string) =>
    resendRoute.POST(request(), { params: Promise.resolve({ id }) });

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
    mailer = (await import("~/lib/appMailer")).mailer;
    invites = await import("~/app/api/admin/invites/route");
    resendRoute = await import("~/app/api/admin/invites/[id]/resend/route");
  });
  beforeEach(async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    mockSendEmail.mockReset().mockResolvedValue(ACCEPTED);
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "EmailLog", "Invite", "User" CASCADE`,
    );
    await prisma.user.create({
      data: { id: "pg-ie-me", name: "Pat Admin", email: "pat@pg-ie.test" },
    });
    signInAs(PrivilegeLevel.Admin);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it("commits the invite and its email before calling the provider", async () => {
    // Read through the pool, so an open transaction's rows wouldn't be seen.
    const seen = jest.fn();
    mockSendEmail.mockImplementation(async () => {
      seen(await prisma.invite.count(), await prisma.emailLog.count());
      return ACCEPTED;
    });

    const body = await createdBody();

    expect(seen).toHaveBeenCalledWith(1, 1);
    expect(body.emailState.status).toBe(EmailStatus.SENT);
    expect(JSON.stringify(body)).not.toContain("localhost");
    expect(await prisma.emailLog.findMany()).toMatchObject([
      {
        targetId: body.invite.id,
        toAddress: TO,
        subject: "Pat Admin invited you to Open Source Politics",
      },
    ]);
  });

  it("saves no invite when its email can't be queued", async () => {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "EmailLog" ADD CONSTRAINT "pg_ie_block" CHECK (false) NOT VALID`,
    );
    try {
      expect((await create()).status).toBe(500);
    } finally {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "EmailLog" DROP CONSTRAINT "pg_ie_block"`,
      );
    }
    expect(await prisma.invite.count()).toBe(0);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("queues no email when its invite can't be saved", async () => {
    // Deferred, so it fails the commit, after both rows were written. Prisma doesn't
    // report a failed commit here, so the reply still says 200.
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION pg_ie_refuse() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'pg_ie_refuse'; END $$`,
    );
    try {
      await prisma.$executeRawUnsafe(
        `CREATE CONSTRAINT TRIGGER pg_ie_refuse AFTER INSERT ON "Invite"
         DEFERRABLE INITIALLY DEFERRED
         FOR EACH ROW EXECUTE FUNCTION pg_ie_refuse()`,
      );
      await create();
    } finally {
      await prisma.$executeRawUnsafe(`DROP FUNCTION pg_ie_refuse() CASCADE`);
    }
    expect(await prisma.invite.count()).toBe(0);
    expect(await prisma.emailLog.count()).toBe(0);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("queues no email for an invite that is refused", async () => {
    await create();
    mockSendEmail.mockClear();

    expect((await create()).status).toBe(400);
    expect(await prisma.emailLog.count()).toBe(1);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("still creates the invite when the send fails, and lists the failure", async () => {
    mockSendEmail.mockResolvedValue(REFUSED);

    const response = await create();

    expect(response.status).toBe(200);
    const emailState = {
      status: EmailStatus.FAILED,
      errorMessage: "validation_error (422): Bad address.",
    };
    expect(((await response.json()) as Created).emailState).toEqual(emailState);
    const list = (await (await invites.GET(request())).json()) as {
      invites: unknown[];
    };
    expect(list.invites).toEqual([
      expect.objectContaining({ email: TO, emailState }),
    ]);
  });

  it("doesn't send a waiting email when the list is opened", async () => {
    await create();
    await prisma.emailLog.updateMany({
      data: { status: EmailStatus.QUEUED, nextAttemptAt: new Date(0) },
    });
    mockSendEmail.mockClear();

    expect(await listedStates()).toEqual([EmailStatus.QUEUED]);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  describe("the second try, a minute after the reply", () => {
    const TIMED_OUT = {
      data: null,
      error: { name: "application_error", statusCode: null, message: "" },
    };
    /** Runs what was left for after the reply, without the wait. */
    const runAfterReply = async () => {
      const work = jest.mocked(after).mock.calls[0]![0] as () => Promise<void>;
      const waits: unknown[] = [];
      const timer = jest.spyOn(global, "setTimeout").mockImplementationOnce(((
        run: () => void,
        ms: number,
      ) => {
        waits.push(ms);
        run();
      }) as unknown as typeof setTimeout);
      const done = work();
      timer.mockRestore();
      await done;
      return waits;
    };

    beforeEach(() => jest.mocked(after).mockClear());

    it("sends an email whose first try timed out, with the same key", async () => {
      mockSendEmail.mockResolvedValueOnce(TIMED_OUT);
      expect((await createdBody()).emailState.status).toBe(EmailStatus.QUEUED);
      expect(mockSendEmail).toHaveBeenCalledTimes(1);

      const log = await prisma.emailLog.findFirstOrThrow();
      const dueIn = log.nextAttemptAt!.getTime() - Date.now();
      await prisma.emailLog.updateMany({
        data: { nextAttemptAt: new Date(0) },
      });
      const [wait] = await runAfterReply();

      expect(wait).toBeGreaterThan(dueIn);
      expect(await listedStates()).toEqual([EmailStatus.SENT]);
      const keys = mockSendEmail.mock.calls.map(
        ([, options]) => (options as { idempotencyKey: string }).idempotencyKey,
      );
      expect(keys).toEqual([`${log.id}:1`, `${log.id}:1`]);
    });

    it("follows a resend that timed out too", async () => {
      mockSendEmail.mockResolvedValueOnce(REFUSED);
      const { invite } = await createdBody();
      expect(after).not.toHaveBeenCalled();
      mockSendEmail.mockResolvedValueOnce(TIMED_OUT);

      expect((await resend(invite.id)).status).toBe(200);
      await prisma.emailLog.updateMany({
        data: { nextAttemptAt: new Date(0) },
      });
      await runAfterReply();

      expect(await listedStates()).toEqual([EmailStatus.SENT]);
    });

    it("isn't planned for an email that was sent", async () => {
      await create();

      expect(after).not.toHaveBeenCalled();
    });
  });

  it("still creates the invite when sending throws", async () => {
    jest.spyOn(mailer, "deliver").mockRejectedValue(new Error("db is down"));

    const response = await create();

    expect(response.status).toBe(200);
    expect(((await response.json()) as Created).emailState.status).toBe(
      EmailStatus.QUEUED,
    );
    expect(await prisma.invite.count()).toBe(1);
  });

  it.each([true, false])(
    "tells the list whether everyone is emailed (%p)",
    async (everyone) => {
      jest.replaceProperty(mailer, "sendsToEveryone", everyone);

      expect(await (await invites.GET(request())).json()).toMatchObject({
        emailsEveryone: everyone,
      });
    },
  );

  it("lists an invite from before invites were emailed", async () => {
    await create();
    await prisma.emailLog.deleteMany();

    const list = (await (await invites.GET(request())).json()) as {
      invites: unknown[];
    };
    expect(list.invites).toEqual([
      expect.objectContaining({ emailState: null }),
    ]);
  });

  it.each([
    PrivilegeLevel.Leader,
    PrivilegeLevel.RequestAccess,
    PrivilegeLevel.ReadAccess,
  ])("refuses to list invites and their emails to a %s", async (level) => {
    await create();
    signInAs(level);

    const response = await invites.GET(request());

    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain(TO);
  });

  describe("resending", () => {
    let id: string;
    beforeEach(async () => {
      mockSendEmail.mockResolvedValue(REFUSED);
      id = (await createdBody()).invite.id;
      mockSendEmail.mockReset().mockResolvedValue(ACCEPTED);
    });

    it("sends a failed email once on a double click", async () => {
      const responses = await Promise.all([resend(id), resend(id)]);

      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
      expect((await resend(id)).status).toBe(409);
    });

    it.each([
      PrivilegeLevel.Leader,
      PrivilegeLevel.RequestAccess,
      PrivilegeLevel.ReadAccess,
    ])("refuses a %s", async (level) => {
      signInAs(level);

      expect((await resend(id)).status).toBe(403);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it("refuses someone who isn't signed in", async () => {
      mockAuth.mockResolvedValue(null);

      expect((await resend(id)).status).toBe(401);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it("doesn't report a failed resend when only saving the result failed", async () => {
      jest.spyOn(mailer, "deliver").mockRejectedValue(new Error("db is down"));

      const response = await resend(id);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        emailState: { status: EmailStatus.QUEUED, errorMessage: null },
      });
      expect(await prisma.emailLog.findFirst()).toMatchObject({
        status: EmailStatus.QUEUED,
        sendNumber: 2,
      });
    });

    it("refuses an invite that was deleted, and one that doesn't exist", async () => {
      await prisma.invite.update({ where: { id }, data: { deleted: true } });

      expect((await resend(id)).status).toBe(409);
      expect((await resend("nope")).status).toBe(409);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });
  });
});
