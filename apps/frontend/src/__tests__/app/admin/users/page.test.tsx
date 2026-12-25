import type React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import AdminUsersPage from "~/app/admin/users/page";
import prisma from "~/lib/prisma";
import { mockJsonResponse } from "../../../utils/testUtils";

jest.mock("~/lib/getAdminPageAccess", () => ({
  getAdminPageAccess: jest.fn().mockResolvedValue({ ok: true }),
}));
jest.mock("~/app/api/lib/committeeValidation", () => ({
  getActiveTermId: jest.fn().mockResolvedValue("term-1"),
}));
jest.mock("~/lib/prisma", () => ({
  __esModule: true,
  default: {
    committeeTerm: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    committeeList: { findMany: jest.fn() },
  },
}));
jest.mock("next/navigation", () => {
  const router = { refresh: jest.fn() };
  return { useRouter: () => router };
});
jest.mock("~/components/ui/use-toast", () => {
  const toast = jest.fn();
  return { useToast: () => ({ toast }) };
});

type SearchParams = Record<string, string | string[]>;

/** Runs both of the page's server components, since the test renderer can't. */
async function pageFor(searchParams: SearchParams) {
  const page = (await AdminUsersPage({
    searchParams: Promise.resolve(searchParams),
  })) as React.ReactElement<{ params: SearchParams }>;
  const Content = page.type as (props: {
    params: SearchParams;
  }) => Promise<React.ReactElement>;
  return Content(page.props);
}

const originalFetch = globalThis.fetch;
beforeEach(() => {
  jest
    .mocked(prisma.committeeTerm.findMany)
    .mockResolvedValue([
      { id: "term-1", label: "2026-2028", isActive: true },
    ] as never);
  jest.mocked(prisma.user.findMany).mockResolvedValue([
    {
      id: "leader-1",
      name: "Lee Leader",
      email: "lee@example.test",
      privilegeLevel: PrivilegeLevel.Leader,
      jurisdictions: [],
    },
  ] as never);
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
