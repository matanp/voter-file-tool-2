/** @jest-environment node */
import type { PrismaClient } from "@prisma/client";
import { templates } from "~/lib/mailer/templates";

const TOKEN = "cd".repeat(32);

function contentFor(
  invite: { customMessage?: string | null } = {},
  inviterName: string | null = "Pat O'Admin",
) {
  const prisma = {
    invite: {
      findFirst: () =>
        Promise.resolve({
          email: "invitee@example.test",
          token: TOKEN,
          customMessage: "Hello & welcome.\nSee you Tuesday.",
          expiresAt: new Date("2027-01-02T02:05:00Z"),
          createdBy: "admin-1",
          ...invite,
        }),
    },
    user: { findUnique: () => Promise.resolve({ name: inviterName }) },
  } as unknown as PrismaClient;
  return templates.invite.content(
    { prisma, appUrl: "https://app.test/", timeZone: "America/New_York" },
    "invite-1",
  );
}

describe("the invite email", () => {
  afterEach(() => jest.useRealTimers());

  it("renders exactly this", async () => {
    expect(await contentFor()).toMatchSnapshot();
  });

  it("renders the same at another time", async () => {
    const first = await contentFor();
    jest.useFakeTimers({
      now: new Date("2027-01-01T12:00:00Z"),
      doNotFake: ["nextTick", "setImmediate", "setTimeout", "queueMicrotask"],
    });
    expect(await contentFor()).toEqual(first);
  });

  it("leaves out an empty message, and names an inviter without a name", async () => {
    const content = await contentFor({ customMessage: "  " }, null);

    expect(content?.text).toMatch(
      /^An administrator invited you to Open Source Politics\.\n\nAccept/,
    );
    expect(content?.html).toContain(
      "An administrator invited you to Open Source Politics</h1>",
    );
    expect(content?.html).not.toContain("Message from");
  });

  it("doesn't capitalize an unnamed inviter inside a sentence", async () => {
    const content = await contentFor({}, null);

    for (const body of [content?.html, content?.text]) {
      expect(body).toContain("Message from an administrator");
      expect(body).toContain("because an administrator invited you.");
    }
  });

  it("keeps the message's line breaks, and its markup as text", async () => {
    const content = await contentFor({
      customMessage: "One\r\nTwo\n\n<b>Three</b>",
    });

    expect(content?.html).toContain(
      "</div>One<br/>Two<br/><br/>&lt;b&gt;Three&lt;/b&gt;</td>",
    );
    expect(content?.text).toContain(
      "Message from Pat O'Admin:\nOne\r\nTwo\n\n<b>Three</b>\n\nAccept",
    );
  });

  it("has a subject without the token", () => {
    expect(templates.invite.subject({ inviterName: "Pat" })).toBe(
      "Pat invited you to Open Source Politics",
    );
  });
});
