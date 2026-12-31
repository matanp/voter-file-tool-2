import type React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import AdminUsersPage from "~/app/admin/users/page";
import { getActiveTermId } from "~/app/api/lib/committeeValidation";
import prisma from "~/lib/prisma";
import { mockAuthSession } from "../../../utils/mocks";
import { createMockSession, mockJsonResponse } from "../../../utils/testUtils";

jest.mock("~/app/api/lib/committeeValidation", () => ({
  getActiveTermId: jest.fn().mockResolvedValue("term-1"),
}));
jest.mock("~/lib/prisma", () => ({
  __esModule: true,
  default: {
    committeeTerm: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    privilegedUser: { findMany: jest.fn() },
    committeeList: { findMany: jest.fn() },
  },
}));
jest.mock("next/navigation", () => {
  const router = { refresh: jest.fn() };
  return { useRouter: () => router };
});
// It loads as an ES module, which Jest can't run.
jest.mock("next-auth/react", () => ({ useSession: jest.fn() }));
jest.mock("~/components/ui/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});

type SearchParams = Record<string, string | string[]>;

type ContentProps = { params: SearchParams; currentUserId: string };

/** Runs both of the page's server components, since the test renderer can't. */
async function pageFor(searchParams: SearchParams) {
  const page = (await AdminUsersPage({
    searchParams: Promise.resolve(searchParams),
  })) as React.ReactElement<ContentProps>;
  const Content = page.type as (
    props: ContentProps,
  ) => Promise<React.ReactElement>;
  return Content(page.props);
}

const userRow = (id: string, privilegeLevel: PrivilegeLevel, live = false) => ({
  id,
  name: null,
  email: `${id}@example.test`,
  privilegeLevel,
  sessions: live ? [{ userId: id }] : [],
  jurisdictions: [],
});

const originalFetch = globalThis.fetch;
const signInAs = (privilegeLevel: PrivilegeLevel) =>
  mockAuthSession(
    createMockSession({ user: { id: "admin-1", privilegeLevel } }),
  );

beforeEach(() => {
  jest.clearAllMocks();
  signInAs(PrivilegeLevel.Admin);
  jest
    .mocked(prisma.committeeTerm.findMany)
    .mockResolvedValue([
      { id: "term-1", label: "2026-2028", isActive: true },
    ] as never);
  jest
    .mocked(prisma.user.findMany)
    .mockResolvedValue([userRow("leader-1", PrivilegeLevel.Leader)] as never);
  jest
    .mocked(prisma.privilegedUser.findMany)
    .mockResolvedValue([{ email: "leader-1@example.test" }] as never);
  jest.mocked(prisma.committeeList.findMany).mockResolvedValue([
    { cityTown: "ROCHESTER", legDistrict: 17 },
    { cityTown: "GREECE", legDistrict: 50 },
  ] as never);
  globalThis.fetch = jest
    .fn()
    .mockResolvedValue(mockJsonResponse({ invites: [] }));
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("follows the URL's area from one link to the next, and back to none", async () => {
  const cityPicker = () =>
    screen.getByRole("combobox", { name: "City or town" });
  const manage = () =>
    userEvent.click(screen.getByRole("button", { name: "Manage" }));

  // A repeated param uses its first value.
  const { rerender } = render(
    await pageFor({ town: ["ROCHESTER", "GREECE"], ld: "17" }),
  );
  expect(
    screen.getByText("Assign a Leader to ROCHESTER — LD 17"),
  ).toBeInTheDocument();
  await manage();
  expect(cityPicker()).toHaveTextContent("ROCHESTER");

  rerender(await pageFor({ town: "GREECE", ld: "50", invites: "open" }));
  expect(await screen.findByText("Invites (0)")).toBeInTheDocument();
  expect(
    screen.getByText("Leader invites for GREECE — LD 50"),
  ).toBeInTheDocument();

  rerender(await pageFor({}));
  expect(screen.queryByText(/Leader invites for/)).not.toBeInTheDocument();
  await manage();
  expect(cityPicker()).toHaveTextContent("Select city");
});

it("opens on the invites, list first, from the Admin home's link", async () => {
  render(await pageFor({ tab: "invites" }));

  const list = await screen.findByText("Invites (0)");
  const form = screen.getByText("Create New Invite");
  expect(
    list.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("lists every account, with no access for one that has no grant and no session", async () => {
  jest
    .mocked(prisma.user.findMany)
    .mockResolvedValue([
      userRow("granted", PrivilegeLevel.RequestAccess),
      userRow("signed-in", PrivilegeLevel.ReadAccess, true),
      userRow("gone", PrivilegeLevel.ReadAccess),
    ] as never);
  jest
    .mocked(prisma.privilegedUser.findMany)
    .mockResolvedValue([{ email: "granted@example.test" }] as never);

  render(await pageFor({}));

  const row = (id: string) =>
    screen.getByRole("row", { name: new RegExp(`${id}@example.test`) });
  expect(row("granted")).toHaveTextContent("Request Access");
  expect(row("signed-in")).toHaveTextContent("Read Access");
  expect(row("gone")).toHaveTextContent("No access");
  const [query] = jest.mocked(prisma.user.findMany).mock.calls[0]!;
  expect(query?.select?.sessions).toMatchObject({
    where: { expires: { gt: expect.any(Date) }, updatedAt: { gt: expect.any(Date) } },
  });
  const { updatedAt } = (
    query?.select?.sessions as { where: { updatedAt: { gt: Date } } }
  ).where;
  expect((Date.now() - updatedAt.gt.getTime()) / 86_400_000).toBeCloseTo(7, 2);
  expect(
    screen.getAllByRole("button", { name: /^Revoke access for/ }),
  ).toHaveLength(2);
});

it("still lists accounts to revoke when no term is active", async () => {
  jest
    .mocked(getActiveTermId)
    .mockRejectedValueOnce(new Error("No active term"));

  render(await pageFor({}));

  expect(screen.getByText("Active term required")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Revoke access for leader-1@example.test" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Manage" }),
  ).not.toBeInTheDocument();
});

it("shows a Leader no accounts, and reads none", async () => {
  signInAs(PrivilegeLevel.Leader);

  const page = (await AdminUsersPage({
    searchParams: Promise.resolve({}),
  })) as React.ReactElement;

  expect(page.type).toBe(AdminPageAccessDenied);
  expect(prisma.user.findMany).not.toHaveBeenCalled();
  expect(prisma.privilegedUser.findMany).not.toHaveBeenCalled();
});

it.each(["-1", "0"])(
  "offers a town without districts only as a whole, even from a link to ld=%s",
  async (ld) => {
    jest
      .mocked(prisma.committeeList.findMany)
      .mockResolvedValue([{ cityTown: "WHEATLAND", legDistrict: -1 }] as never);
    render(await pageFor({ town: "WHEATLAND", ld }));

    expect(screen.getByText("Assign a Leader to WHEATLAND")).toBeInTheDocument();
    expect(
      screen.getByText(/WHEATLAND has no legislative districts/),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Manage" }));
    const picker = screen.getByRole("combobox", {
      name: "Legislative district",
    });
    expect(picker).not.toHaveTextContent(/-1|0|All districts/);
    await userEvent.click(picker);
    expect(
      (await screen.findAllByRole("option")).map((o) => o.textContent),
    ).toEqual(["All districts"]);
  },
);
