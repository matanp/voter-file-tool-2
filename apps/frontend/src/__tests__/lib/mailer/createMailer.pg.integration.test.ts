/**
 * PostgreSQL-backed checks of the email queue: what is sent, which failures are
 * retried and with which key, that two senders never send the same email, and that
 * a late answer can't overwrite a newer one.
 *
 * Run with `pnpm --filter voter-file-tool test:pg`; skips without a local
 * test URL.
 */
import {
  EmailStatus,
  PrivilegeLevel,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import { claimEmailLog } from "@voter-file-tool/shared-prisma";
import { inspect } from "node:util";
import type * as AppMailerModule from "~/lib/appMailer";
import {
  createMailer,
  type Mailer,
  type MailerConfig,
} from "~/lib/mailer/createMailer";

const canRunPg = Boolean(process.env.POSTGRES_PRISMA_URL_TEST);
if (!canRunPg) {
  console.warn(
    "Skipping PostgreSQL integration tests: set POSTGRES_PRISMA_URL_TEST, or use a localhost POSTGRES_PRISMA_URL",
  );
}
const describePg = canRunPg ? describe : describe.skip;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const TOKEN = "ab".repeat(32);
const INVITE = "pg-ml-invite";
const LOG = "pg-ml-log";
const TO = "invitee@pg-ml.test";

type Answer = { data?: { id: string }; error?: unknown };
type SentPayload = Record<string, unknown> & { html: string; text: string };

const accepted = (id = "msg-1"): Answer => ({ data: { id } });
const refused = (
  name: string,
  statusCode: number | null,
  message = "No.",
): Answer => ({ error: { name, statusCode, message } });

describePg("the mailer (PostgreSQL)", () => {
  let prisma: PrismaClient;
  const originalEnv = process.env;
  const sendEmail = jest.fn<
    Promise<Answer>,
    [SentPayload, { idempotencyKey: string; signal: AbortSignal }]
  >();

  const makeMailer = (config: Partial<MailerConfig> = {}) =>
    createMailer({
      prisma,
      enabled: true,
      allowedTo: "*",
      appUrl: "https://app.test",
      timeZone: "America/New_York",
      sendEmail: sendEmail as unknown as MailerConfig["sendEmail"],
      ...config,
    });

  const queue = (data: Partial<Prisma.EmailLogUncheckedCreateInput> = {}) =>
    prisma.emailLog.create({
      data: {
        id: LOG,
        toAddress: TO,
        templateId: "invite",
        subject: "Pat invited you to Open Source Politics",
        targetType: "Invite",
        targetId: INVITE,
        ...data,
      },
    });
  const update = (data: Prisma.EmailLogUpdateInput) =>
    prisma.emailLog.update({ where: { id: LOG }, data });
  const find = () => prisma.emailLog.findUniqueOrThrow({ where: { id: LOG } });
  const keys = () => sendEmail.mock.calls.map(([, o]) => o.idempotencyKey);
  const soon = () => Date.now() + HOUR_MS;

  const resend = async (mailer: Mailer) => {
    const id = await mailer.requeue("invite", INVITE);
    return id && mailer.deliver(id);
  };

  /** A sender that doesn't answer until it is told to. */
  function heldAnswer() {
    let answer!: (value: Answer) => void;
    let started!: () => void;
    const hasStarted = new Promise<void>((resolve) => (started = resolve));
    sendEmail.mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => (answer = resolve));
    });
    return { hasStarted, answer: (value: Answer) => answer(value) };
  }

  beforeAll(async () => {
    prisma = (await import("~/lib/prisma")).default;
  });

  beforeEach(async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    sendEmail.mockReset().mockResolvedValue(accepted());
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE "EmailLog", "Invite", "User" CASCADE`,
    );
    await prisma.user.create({
      data: { id: "pg-ml-admin", name: "Pat Admin", email: "pat@pg-ml.test" },
    });
    await prisma.invite.create({
      data: {
        id: INVITE,
        email: TO,
        token: TOKEN,
        privilegeLevel: PrivilegeLevel.ReadAccess,
        customMessage: "Welcome <b>aboard</b>",
        expiresAt: new Date(Date.now() + 7 * 24 * HOUR_MS),
        createdBy: "pg-ml-admin",
      },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  describe("what is sent and stored", () => {
    it("sends the invite, and stores nothing that holds its token", async () => {
      await queue();

      const state = await makeMailer({ replyTo: "help@app.test" }).deliver(LOG);

      expect(state).toEqual({ status: EmailStatus.SENT, errorMessage: null });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      const [payload, options] = sendEmail.mock.calls[0]!;
      // The whole list of what reaches the provider.
      expect(Object.keys(payload).sort()).toEqual([
        "from",
        "html",
        "replyTo",
        "subject",
        "text",
        "to",
      ]);
      expect(payload.to).toBe(TO);
      expect(payload.subject).not.toContain(TOKEN);
      const url = `https://app.test/auth/invite/${TOKEN}`;
      expect(payload.text).toContain(url);
      expect(payload.html).toContain(`>${url}</a>`);
      expect(payload.html).toContain("Welcome &lt;b&gt;aboard&lt;/b&gt;");
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(options.idempotencyKey).toBe(`${LOG}:1`);

      const stored = await find();
      expect(stored).toMatchObject({
        status: EmailStatus.SENT,
        providerMessageId: "msg-1",
        attempts: 1,
        leaseUntil: null,
      });
      const row = JSON.stringify(stored);
      expect(row).not.toContain(TOKEN);
      expect(row).not.toContain("aboard");
    });

    it("keeps a token out of a stored error", async () => {
      await queue();
      sendEmail.mockResolvedValue(
        refused("validation_error", 422, `Bad link /auth/invite/${TOKEN}`),
      );

      await makeMailer().deliver(LOG);

      expect((await find()).errorMessage).toBe(
        "validation_error (422): Bad link /auth/invite/:token",
      );
    });

    it("keeps the token out of the log when APP_URL is malformed", async () => {
      await queue();

      await makeMailer({ appUrl: "app.test:443" }).deliver(LOG);

      const logged = inspect(jest.mocked(console.error).mock.calls);
      expect(logged).toContain("attempt failed");
      expect(logged).not.toContain(TOKEN);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("keeps an API key that can't go in a header out of the log", async () => {
      await queue();

      await makeMailer({ sendEmail: undefined, apiKey: "re_one\ntwo" }).deliver(
        LOG,
      );

      const logged = inspect(jest.mocked(console.error).mock.calls);
      expect(logged).toContain("[key]");
      expect(logged).not.toContain("re_one");
    });

    it("puts a queued subject on one line and the address in lowercase", async () => {
      const id = await prisma.$transaction((tx) =>
        makeMailer().enqueue(tx, {
          to: " Invitee@PG-ML.test ",
          template: "invite",
          props: { inviterName: "Pat\r\nBcc: x@y.test" },
          targetId: INVITE,
        }),
      );

      expect(
        await prisma.emailLog.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({
        toAddress: TO,
        subject: "Pat Bcc: x@y.test invited you to Open Source Politics",
        status: EmailStatus.QUEUED,
        targetType: "Invite",
      });
    });
  });

  describe("when nothing may be sent", () => {
    it("skips the email outside production, and leaves other emails alone", async () => {
      await queue();
      const mailer = makeMailer({ enabled: false });

      expect(await mailer.sweep(soon())).toEqual({ tried: 0 });
      expect((await find()).status).toBe(EmailStatus.QUEUED);

      expect(await mailer.deliver(LOG)).toEqual({
        status: EmailStatus.SKIPPED,
        errorMessage: "DISABLED",
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it.each([undefined, ""])(
      "fails the email when APP_URL is %p",
      async (appUrl) => {
        await queue();

        expect(await makeMailer({ appUrl }).deliver(LOG)).toEqual({
          status: EmailStatus.FAILED,
          errorMessage: "Email isn't set up: APP_URL missing",
        });
        expect(sendEmail).not.toHaveBeenCalled();
      },
    );

    it.each([
      [undefined, "*", EmailStatus.SKIPPED],
      ["preview", "*", EmailStatus.SKIPPED],
      ["production", undefined, EmailStatus.SKIPPED],
      ["production", "someone@pg-ml.test", EmailStatus.SKIPPED],
      ["production", "*", EmailStatus.FAILED],
    ])(
      "the app's own mailer calls nobody when VERCEL_ENV is %p, EMAIL_ALLOWED_TO is %p and APP_URL is unset",
      async (vercelEnv, allowedTo, status) => {
        await queue();
        process.env = {
          ...originalEnv,
          VERCEL_ENV: vercelEnv,
          EMAIL_ALLOWED_TO: allowedTo,
          RESEND_API_KEY: "re_test",
          APP_URL: undefined,
          NEXTAUTH_URL: "http://localhost:3000",
        };
        const fetchSpy = jest
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new Error("no network in tests"));
        let app!: typeof AppMailerModule;
        // The isolated modules need a client of their own, not the shared one.
        const shared = globalThis.prisma;
        globalThis.prisma = undefined;
        await jest.isolateModulesAsync(async () => {
          app = await import("~/lib/appMailer");
        });
        const isolated = globalThis.prisma as PrismaClient | undefined;
        globalThis.prisma = shared;

        expect((await app.mailer.deliver(LOG)).status).toBe(status);
        expect(fetchSpy).not.toHaveBeenCalled();
        await isolated?.$disconnect();
      },
    );

    it.each([
      ["not set", undefined],
      ["an unlisted address", "someone@pg-ml.test"],
      ["a bad value", `${TO}, oops`],
    ])(
      "skips the email when EMAIL_ALLOWED_TO is %s, whatever a guard says",
      async (_name, allowedTo) => {
        await queue();
        const mailer = makeMailer({
          allowedTo,
          appUrl: undefined,
          guards: [() => Promise.resolve("allow")],
        });

        expect(await mailer.deliver(LOG)).toEqual({
          status: EmailStatus.SKIPPED,
          errorMessage: "NOT_ALLOWED",
        });
        expect(sendEmail).not.toHaveBeenCalled();
      },
    );

    it("emails a listed address", async () => {
      await queue();
      const mailer = makeMailer({ allowedTo: `a@pg-ml.test, ${TO}` });

      expect((await mailer.deliver(LOG)).status).toBe(EmailStatus.SENT);
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it("skips a retry once its address is no longer allowed", async () => {
      await queue();
      sendEmail.mockResolvedValue(refused("internal_server_error", 500));
      await makeMailer({ allowedTo: TO }).deliver(LOG);
      await update({ nextAttemptAt: new Date(0) });

      expect(await makeMailer({ allowedTo: "" }).sweep(soon())).toEqual({
        tried: 1,
      });
      expect(await find()).toMatchObject({
        status: EmailStatus.SKIPPED,
        errorMessage: "UNCONFIRMED: NOT_ALLOWED",
      });
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it("skips a resend to an address that is no longer allowed", async () => {
      await queue({ status: EmailStatus.FAILED });

      expect(await resend(makeMailer({ allowedTo: "" }))).toMatchObject({
        status: EmailStatus.SKIPPED,
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("doesn't send what was skipped while it was off, once it is on", async () => {
      await queue();
      await makeMailer({ allowedTo: undefined }).deliver(LOG);

      const mailer = makeMailer({ allowedTo: "*" });
      await mailer.sweep(soon());
      await mailer.deliver(LOG);
      expect(await resend(mailer)).toBeNull();

      expect((await find()).status).toBe(EmailStatus.SKIPPED);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it.each([
      [true, "*", true],
      [true, TO, false],
      [true, undefined, false],
      [false, "*", false],
    ])(
      "with enabled %p and EMAIL_ALLOWED_TO %p, sendsToEveryone is %p",
      (enabled, allowedTo, expected) => {
        expect(makeMailer({ enabled, allowedTo }).sendsToEveryone).toBe(
          expected,
        );
      },
    );

    it("skips an address that bounced before", async () => {
      await queue();
      await queue({
        id: "old",
        targetId: "other",
        status: EmailStatus.BOUNCED,
      });

      expect(await makeMailer().deliver(LOG)).toEqual({
        status: EmailStatus.SKIPPED,
        errorMessage: "SUPPRESSED: earlier BOUNCED (old)",
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it.each<[string, Prisma.InviteUpdateInput]>([
      ["deleted", { deleted: true }],
      ["used", { usedAt: new Date() }],
      ["expired", { expiresAt: new Date(0) }],
    ])("skips an invite that was %s", async (_name, data) => {
      await queue();
      await prisma.invite.update({ where: { id: INVITE }, data });

      expect((await makeMailer().deliver(LOG)).status).toBe(
        EmailStatus.SKIPPED,
      );
      expect(sendEmail).not.toHaveBeenCalled();
    });
  });

  describe("automatic retries", () => {
    it.each([
      ["a timeout", refused("application_error", null)],
      ["a rate limit", refused("rate_limit_exceeded", 429)],
      ["a server error", refused("internal_server_error", 500)],
      [
        "an earlier try still in progress",
        refused("concurrent_idempotent_requests", 409),
      ],
    ])(
      "tries again after %s: same key, 4 times at most",
      async (_n, answer) => {
        await queue();
        sendEmail.mockResolvedValue(answer);
        const mailer = makeMailer();

        expect((await mailer.deliver(LOG)).status).toBe(EmailStatus.QUEUED);
        // Not due yet.
        expect(await mailer.sweep(soon())).toEqual({ tried: 0 });

        await update({ nextAttemptAt: new Date(Date.now() - 1000) });
        // One run tries it once, however long the run has left.
        expect(await mailer.sweep(soon())).toEqual({ tried: 1 });
        expect((await find()).status).toBe(EmailStatus.QUEUED);

        await update({ nextAttemptAt: new Date(Date.now() - 1000) });
        expect(await mailer.sweep(soon())).toEqual({ tried: 1 });
        expect((await find()).status).toBe(EmailStatus.QUEUED);

        await update({ nextAttemptAt: new Date(Date.now() - 1000) });
        await mailer.sweep(soon());
        expect(await find()).toMatchObject({
          status: EmailStatus.FAILED,
          attempts: 4,
        });

        await mailer.sweep(soon());
        expect(keys()).toEqual(Array(4).fill(`${LOG}:1`));
        // The provider refuses a repeated key with different contents.
        const [first, ...later] = sendEmail.mock.calls.map(([p]) => p);
        expect(later).toEqual([first, first, first]);
      },
    );

    it.each([
      ["a bad address", refused("validation_error", 422)],
      ["a bad API key", refused("invalid_api_key", 403)],
      ["a used-up quota", refused("daily_quota_exceeded", 429)],
    ])("fails straight away after %s", async (_name, answer) => {
      await queue();
      sendEmail.mockResolvedValue(answer);

      expect((await makeMailer().deliver(LOG)).status).toBe(EmailStatus.FAILED);
    });

    it("stops 23 hours after the first try", async () => {
      await queue({
        attempts: 1,
        firstAttemptAt: new Date(Date.now() - 23 * HOUR_MS - MINUTE_MS),
        errorMessage: "earlier error",
      });

      await makeMailer().sweep(soon());

      expect(await find()).toMatchObject({
        status: EmailStatus.FAILED,
        errorMessage: "earlier error",
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("still tries again a little before 23 hours", async () => {
      await queue({
        attempts: 1,
        firstAttemptAt: new Date(Date.now() - 23 * HOUR_MS + MINUTE_MS),
      });

      await makeMailer().sweep(soon());

      expect((await find()).status).toBe(EmailStatus.SENT);
    });

    it("sends an email whose sender never started, however old", async () => {
      await queue({ createdAt: new Date(Date.now() - 48 * HOUR_MS) });

      await makeMailer().sweep(soon());

      expect((await find()).status).toBe(EmailStatus.SENT);
    });

    it("tries again after an error in preparing the email", async () => {
      await queue();
      const guard = jest.fn().mockRejectedValue(new Error("db"));

      expect(await makeMailer({ guards: [guard] }).deliver(LOG)).toEqual({
        status: EmailStatus.QUEUED,
        errorMessage: "The email couldn't be prepared or sent",
      });
    });

    it("doesn't claim nothing was sent when an invite closes after a lost answer", async () => {
      await queue();
      sendEmail.mockResolvedValue(refused("application_error", null));
      const mailer = makeMailer();
      await mailer.deliver(LOG);
      await prisma.invite.update({
        where: { id: INVITE },
        data: { usedAt: new Date() },
      });
      await update({ nextAttemptAt: new Date(0) });

      await mailer.sweep(soon());

      expect(await find()).toMatchObject({
        status: EmailStatus.SKIPPED,
        errorMessage: "UNCONFIRMED: TARGET_CLOSED",
      });
    });

    it("doesn't claim nothing was sent when a resent invite closes before its send", async () => {
      await queue({ sendNumber: 2 });
      await prisma.invite.update({
        where: { id: INVITE },
        data: { usedAt: new Date() },
      });

      await makeMailer().sweep(soon());

      expect(await find()).toMatchObject({
        status: EmailStatus.SKIPPED,
        errorMessage: "UNCONFIRMED: TARGET_CLOSED",
      });
    });

    it("warns that a refused email may have been sent when an earlier answer was lost", async () => {
      await queue();
      const mailer = makeMailer();
      sendEmail.mockResolvedValueOnce(refused("application_error", null));
      await mailer.deliver(LOG);
      await update({ nextAttemptAt: new Date(0) });
      sendEmail.mockResolvedValueOnce(refused("invalid_access", 403));

      await mailer.sweep(soon());

      expect(await find()).toMatchObject({
        status: EmailStatus.FAILED,
        errorMessage:
          "invalid_access (403): No. An earlier try may have been sent",
      });
    });

    it("starts no email it may not have time to finish", async () => {
      await queue();

      expect(await makeMailer().sweep(Date.now() + 5000)).toEqual({ tried: 0 });
      expect((await find()).status).toBe(EmailStatus.QUEUED);
    });
  });

  describe("two senders", () => {
    it("send each email once", async () => {
      const ids = Array.from({ length: 6 }, (_, i) => `pg-ml-${i}`);
      for (const id of ids) {
        await prisma.invite.create({
          data: {
            id,
            email: `${id}@pg-ml.test`,
            token: id,
            privilegeLevel: PrivilegeLevel.ReadAccess,
            expiresAt: new Date(Date.now() + HOUR_MS),
            createdBy: "pg-ml-admin",
          },
        });
        await queue({ id, targetId: id, toAddress: `${id}@pg-ml.test` });
      }
      let n = 0;
      sendEmail.mockImplementation(async () => accepted(`msg-${(n += 1)}`));

      const mailer = makeMailer();
      await Promise.all([1, 2, 3].map(() => mailer.sweep(soon())));

      expect(keys().sort()).toEqual(ids.map((id) => `${id}:1`));
    });

    it.each([
      ["that email", { id: LOG }],
      ["the next email due", {}],
    ])(
      "never both claim an email when they ask for %s at once",
      async (_, which) => {
        await queue();
        const waitingForLock = async () => {
          const [row] = await prisma.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (
              SELECT FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
            ) AS waiting`;
          return row!.waiting;
        };

        // The second claim starts before the first commits, so it can't see it yet.
        let second!: ReturnType<typeof claimEmailLog>;
        const first = await prisma.$transaction(
          async (tx) => {
            const claim = await claimEmailLog(tx, which);
            let answered = false;
            second = claimEmailLog(prisma, which).finally(
              () => (answered = true),
            );
            while (!answered && !(await waitingForLock())) {
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            return claim;
          },
          { timeout: 4000 },
        );

        expect(first).toMatchObject({ id: LOG, attempts: 1 });
        expect(await second).toBeNull();
        expect((await find()).attempts).toBe(1);
      },
    );

    it("leave a leased email alone until its 2 minutes are over", async () => {
      await queue();
      const { hasStarted, answer } = heldAnswer();
      const mailer = makeMailer();
      const first = mailer.deliver(LOG);
      await hasStarted;

      const lease = (await find()).leaseUntil!.getTime() - Date.now();
      expect(lease).toBeGreaterThan(1.8 * MINUTE_MS);
      expect(lease).toBeLessThanOrEqual(2 * MINUTE_MS + 1000);
      expect(await mailer.sweep(soon())).toEqual({ tried: 0 });

      // The first sender is taken for crashed; the second uses the same key.
      await update({ leaseUntil: new Date(Date.now() - 1000) });
      expect(await mailer.sweep(soon())).toEqual({ tried: 1 });
      expect(keys()).toEqual([`${LOG}:1`, `${LOG}:1`]);

      answer(refused("validation_error", 422));
      await first;
      expect((await find()).status).toBe(EmailStatus.SENT);
    });

    it("ignore a failure that arrives after another attempt took over", async () => {
      await queue();
      const mailer = makeMailer();
      const first = heldAnswer();
      const second = heldAnswer();
      const firstDone = mailer.deliver(LOG);
      await first.hasStarted;
      await update({ leaseUntil: new Date(0) });
      const secondDone = mailer.deliver(LOG);
      await second.hasStarted;

      first.answer(refused("validation_error", 422));
      await firstDone;

      expect(await find()).toMatchObject({
        status: EmailStatus.SENDING,
        attempts: 2,
        errorMessage: null,
      });
      second.answer(accepted());
      expect((await secondDone).status).toBe(EmailStatus.SENT);
      expect(keys()).toEqual([`${LOG}:1`, `${LOG}:1`]);
    });

    it("record a success that arrives after another attempt failed", async () => {
      await queue();
      const mailer = makeMailer();
      const first = heldAnswer();
      const firstDone = mailer.deliver(LOG);
      await first.hasStarted;
      await update({ leaseUntil: new Date(0) });
      sendEmail.mockResolvedValueOnce(refused("validation_error", 422));
      expect((await mailer.deliver(LOG)).status).toBe(EmailStatus.FAILED);

      first.answer(accepted());

      expect(await firstDone).toEqual({
        status: EmailStatus.SENT,
        errorMessage: null,
      });
    });

    it("fail an email whose last sender crashed", async () => {
      await queue({
        status: EmailStatus.SENDING,
        attempts: 4,
        firstAttemptAt: new Date(Date.now() - HOUR_MS),
        leaseUntil: new Date(Date.now() - 1000),
        errorMessage: "earlier error",
      });

      await makeMailer().sweep(soon());

      expect(await find()).toMatchObject({
        status: EmailStatus.FAILED,
        errorMessage: expect.stringContaining("may have been sent") as string,
      });
      expect(sendEmail).not.toHaveBeenCalled();
    });
  });

  describe("resending", () => {
    it("sends a FAILED email with a new key and fresh retries", async () => {
      await queue({
        status: EmailStatus.FAILED,
        attempts: 3,
        firstAttemptAt: new Date(Date.now() - 48 * HOUR_MS),
        errorMessage: "old",
      });

      expect(await resend(makeMailer())).toEqual({
        status: EmailStatus.SENT,
        errorMessage: null,
      });
      expect(keys()).toEqual([`${LOG}:2`]);
      expect(await find()).toMatchObject({ sendNumber: 2, attempts: 1 });
      expect(await prisma.emailLog.count()).toBe(1);
    });

    // Many rounds, because the two only sometimes overlap.
    it("sends once each time it is asked twice at the same moment", async () => {
      await queue({ status: EmailStatus.FAILED });
      const mailer = makeMailer();
      const rounds = 40;
      let id = 0;
      sendEmail.mockImplementation(async () => accepted(`msg-${(id += 1)}`));

      for (let round = 0; round < rounds; round += 1) {
        await update({ status: EmailStatus.FAILED });
        const states = await Promise.all([resend(mailer), resend(mailer)]);
        expect(states.filter((state) => state === null)).toHaveLength(1);
      }

      expect(keys()).toEqual(
        Array.from({ length: rounds }, (_, round) => `${LOG}:${round + 2}`),
      );
    });

    it("waits for a row that is locked for a moment instead of skipping it", async () => {
      await queue();
      let unlock!: () => void;
      let locked!: () => void;
      const isLocked = new Promise<void>((resolve) => (locked = resolve));
      const held = new Promise<void>((resolve) => (unlock = resolve));
      const holder = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "EmailLog" WHERE "id" = ${LOG} FOR UPDATE`;
        locked();
        await held;
      });
      await isLocked;

      const sending = makeMailer().deliver(LOG);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sendEmail).not.toHaveBeenCalled();
      unlock();
      await holder;

      expect((await sending).status).toBe(EmailStatus.SENT);
    });

    it.each(Object.values(EmailStatus).filter((s) => s !== EmailStatus.FAILED))(
      "refuses a %s email",
      async (status) => {
        await queue({ status });

        expect(await resend(makeMailer())).toBeNull();
        expect(await find()).toMatchObject({ status, sendNumber: 1 });
        expect(sendEmail).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["success", accepted("old-message")],
      ["failure", refused("validation_error", 422)],
    ])("ignores a late %s from before the resend", async (_name, late) => {
      await queue();
      const old = heldAnswer();
      const mailer = makeMailer();
      const first = mailer.deliver(LOG);
      await old.hasStarted;
      await update({ status: EmailStatus.FAILED, leaseUntil: null });

      const newer = heldAnswer();
      const second = resend(mailer);
      await newer.hasStarted;
      old.answer(late);
      await first;
      expect(await find()).toMatchObject({
        status: EmailStatus.SENDING,
        providerMessageId: null,
      });

      newer.answer(accepted("new-message"));
      await second;
      expect(await find()).toMatchObject({
        status: EmailStatus.SENT,
        providerMessageId: "new-message",
      });
    });

    it("doesn't turn a later notice back into SENT", async () => {
      await queue();
      const { hasStarted, answer } = heldAnswer();
      const sending = makeMailer().deliver(LOG);
      await hasStarted;
      await update({ status: EmailStatus.BOUNCED });

      answer(accepted());
      await sending;

      expect((await find()).status).toBe(EmailStatus.BOUNCED);
    });
  });
});
