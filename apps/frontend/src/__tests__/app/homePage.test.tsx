/**
 * `/` (ui-makeover/10): signed-out visitors get the hero; signed-in users get
 * the today page loaded with their actual privilege; a ReadAccess user with a
 * pending invite is still sent to claim it.
 */
import type React from "react";
import { PrivilegeLevel } from "@prisma/client";
import { redirect } from "next/navigation";
import HomePage from "~/app/page";
import { getServerSession } from "~/lib/serverSession";
import { findValidUnusedInvite } from "~/lib/applyPendingInvite";
import { loadHomeSummary } from "~/components/home/loadHomeSummary";
import { SignedOutHero } from "~/components/home/SignedOutHero";
import { HomeToday } from "~/components/home/HomeToday";

jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
jest.mock("~/lib/serverSession", () => ({ getServerSession: jest.fn() }));
jest.mock("~/lib/applyPendingInvite", () => ({
  findValidUnusedInvite: jest.fn(),
}));
jest.mock("~/components/home/loadHomeSummary", () => ({
  loadHomeSummary: jest.fn(),
}));
jest.mock("~/components/home/SignedOutHero", () => ({
  SignedOutHero: () => null,
}));
jest.mock("~/components/home/HomeToday", () => ({
  HomeToday: () => null,
}));

type Session = Awaited<ReturnType<typeof getServerSession>>;

function session(privilegeLevel: PrivilegeLevel): Session {
  return {
    user: {
      id: "user-1",
      name: "Jane Doe",
      email: "jane@example.test",
      privilegeLevel,
    },
    expires: "2099-01-01",
  } as unknown as Session;
}

async function renderPage(search: Record<string, string> = {}) {
  return (await HomePage({
    searchParams: Promise.resolve(search),
  })) as React.ReactElement<{ greeting?: string }>;
}

describe("HomePage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(findValidUnusedInvite).mockResolvedValue(null);
    jest
      .mocked(loadHomeSummary)
      .mockResolvedValue({ kind: "basic", reports: [] });
  });

  it("shows the hero to a signed-out visitor and loads no data", async () => {
    jest.mocked(getServerSession).mockResolvedValue(null);

    const element = await renderPage();

    expect(element.type).toBe(SignedOutHero);
    expect(loadHomeSummary).not.toHaveBeenCalled();
  });

  it.each([PrivilegeLevel.Leader, PrivilegeLevel.Admin])(
    "loads the today page with the actual %s privilege",
    async (level) => {
      jest.mocked(getServerSession).mockResolvedValue(session(level));

      const element = await renderPage();

      expect(element.type).toBe(HomeToday);
      expect(loadHomeSummary).toHaveBeenCalledWith("user-1", level);
      expect(element.props.greeting).toMatch(/, Jane$/);
      expect(findValidUnusedInvite).not.toHaveBeenCalled();
    },
  );

  it("sends a ReadAccess user with a pending invite to claim it", async () => {
    jest
      .mocked(getServerSession)
      .mockResolvedValue(session(PrivilegeLevel.ReadAccess));
    jest
      .mocked(findValidUnusedInvite)
      .mockResolvedValue({ token: "tok 1" } as Awaited<
        ReturnType<typeof findValidUnusedInvite>
      >);

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/auth/invite/tok%201");
  });

  it("skips the invite claim when asked", async () => {
    jest
      .mocked(getServerSession)
      .mockResolvedValue(session(PrivilegeLevel.ReadAccess));

    const element = await renderPage({ skipInviteClaim: "1" });

    expect(findValidUnusedInvite).not.toHaveBeenCalled();
    expect(element.type).toBe(HomeToday);
  });
});
