import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EmailStatus } from "@prisma/client";
import { InviteManagement } from "~/app/admin/users/InviteManagement";
import { mockJsonResponse } from "../../../utils/testUtils";

const mockToast = jest.fn();
jest.mock("~/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

type State = { status: EmailStatus; errorMessage: string | null } | null;
const state = (status: EmailStatus, errorMessage: string | null = null) => ({
  status,
  errorMessage,
});

const invite = (
  emailState: State,
  overrides: Record<string, unknown> = {},
) => ({
  id: "invite-1",
  email: "invitee@example.test",
  token: "token-1",
  privilegeLevel: "ReadAccess",
  customMessage: null,
  expiresAt: "2099-01-01T00:00:00.000Z",
  usedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  jurisdictions: [],
  emailState,
  ...overrides,
});

const RESEND_URL = "/api/admin/invites/invite-1/resend";
const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();
let listed: ReturnType<typeof invite>[];
let posted: unknown;
let emailsEveryone: boolean;

const posts = (url: string) =>
  (fetchMock.mock.calls as [string, RequestInit?][]).filter(
    ([calledUrl, init]) => calledUrl === url && init?.method === "POST",
  );

beforeEach(() => {
  mockToast.mockReset();
  listed = [];
  posted = {};
  emailsEveryone = true;
  fetchMock
    .mockReset()
    .mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        mockJsonResponse(
          init?.method === "POST"
            ? posted
            : { invites: listed, emailsEveryone },
        ),
      ),
    );
  globalThis.fetch = fetchMock;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function open(...invites: ReturnType<typeof invite>[]) {
  listed = invites;
  render(
    <InviteManagement terms={[]} jurisdictionMeta={null} activeTermId={null} />,
  );
  await screen.findByText(`Invites (${invites.length})`);
}
const resendButton = () => screen.queryByRole("button", { name: "Resend" });

describe("an invite's email in the list", () => {
  it.each([true, false])(
    "says every invite is emailed only when that is so (%p)",
    async (everyone) => {
      emailsEveryone = everyone;
      await open();

      expect(screen.queryAllByText(/^Each new invite is emailed/)).toHaveLength(
        everyone ? 1 : 0,
      );
      expect(screen.getByText(/copy .* link and send it/i)).toBeInTheDocument();
    },
  );

  it("doesn't blame a bounce when the address isn't allowed", async () => {
    await open(invite(state("SKIPPED", "NOT_ALLOWED")));

    expect(screen.queryByText(/bounced/)).not.toBeInTheDocument();
    expect(screen.getByTitle("Copy invite URL")).toBeInTheDocument();
  });

  it.each([
    [state("SENT"), "Email sent"],
    [state("QUEUED"), "Email may not have gone out yet"],
    [state("SENDING"), "Sending email"],
    [state("SKIPPED", "DISABLED"), "Not emailed"],
    [state("SKIPPED", "NOT_ALLOWED"), "Not emailed"],
    [state("BOUNCED"), "Email bounced"],
    [
      state("SKIPPED", "UNCONFIRMED: TARGET_CLOSED"),
      "Email may have been sent",
    ],
  ])("shows %j with no Resend button", async (emailState, label) => {
    await open(invite(emailState));

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(resendButton()).not.toBeInTheDocument();
  });

  it("shows why it failed, with Resend and the copy button", async () => {
    await open(invite(state("FAILED", "validation_error (422): Bad address.")));

    expect(screen.getByText("Email failed")).toBeInTheDocument();
    expect(
      screen.getByText(/^validation_error \(422\): Bad address\. Resend it/),
    ).toBeInTheDocument();
    expect(resendButton()).toBeEnabled();
    expect(screen.getByTitle("Copy invite URL")).toBeInTheDocument();
  });

  it.each([
    ["expired", { expiresAt: "2020-01-01T00:00:00.000Z" }],
    ["used", { usedAt: "2026-01-02T00:00:00.000Z" }],
  ])("offers no Resend on an invite that is %s", async (_name, overrides) => {
    await open(invite(state("FAILED"), overrides));

    expect(screen.getByText("Email failed")).toBeInTheDocument();
    expect(resendButton()).not.toBeInTheDocument();
  });

  it("says nothing about an invite from before invites were emailed", async () => {
    await open(invite(null));

    expect(screen.queryByText(/email (sent|failed|not)/i)).toBeNull();
  });

  it("resends once on a double click, then shows the new state", async () => {
    await open(invite(state("FAILED")));
    posted = { emailState: state("SENT") };
    listed = [invite(state("SENT"))];

    await userEvent.dblClick(resendButton()!);

    expect(await screen.findByText("Email sent")).toBeInTheDocument();
    expect(posts(RESEND_URL)).toHaveLength(1);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Email sent", variant: "success" }),
    );
  });

  it.each([
    ["SENDING", "The email is being sent"],
    ["QUEUED", "The email may not have gone out yet"],
  ] as const)("doesn't call a %s email a failure", async (status, title) => {
    await open(invite(state("FAILED")));
    posted = { emailState: state(status) };

    await userEvent.click(resendButton()!);

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title, variant: "default" }),
      ),
    );
  });

  it("shows a refusal and reloads the list", async () => {
    await open(invite(state("FAILED")));
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        mockJsonResponse({ error: "Only a failed one." }, { status: 409 }),
      ),
    );
    listed = [invite(state("SENT"))];

    await userEvent.click(resendButton()!);

    expect(await screen.findByText("Email sent")).toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Couldn't resend the email",
        description: "Only a failed one.",
      }),
    );
  });
});

describe("creating an invite", () => {
  it.each([
    ["SENT", "Invite created and emailed"],
    ["DELIVERED", "Invite created and emailed"],
    ["SENDING", "Invite created. Its email is being sent"],
    ["SKIPPED", "Invite created, not emailed"],
    ["FAILED", "Invite created, but the email wasn't sent"],
    ["QUEUED", "Invite created. Its email may not have gone out yet"],
  ] as const)("says what happened to a %s email", async (status, title) => {
    await open();
    posted = { invite: { id: "invite-1" }, emailState: state(status) };
    listed = [invite(state(status))];
    await userEvent.type(
      screen.getByLabelText("Email Address"),
      "invitee@example.test",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Create Invite" }),
    );

    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title }),
      ),
    );
    const row = await screen.findByText("invitee@example.test");
    expect(within(row.parentElement!).getByText("Active")).toBeInTheDocument();
  });
});
