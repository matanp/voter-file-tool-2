import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { useSession } from "next-auth/react";
import { useCallback, useState } from "react";
import InvitePage from "~/app/auth/invite/[token]/page";
import { fetchJsonResponse } from "~/__tests__/utils/mocks";

const push = jest.fn();
const router = { push };
jest.mock("next/navigation", () => ({
  useParams: () => ({ token: "test-token" }),
  useRouter: () => router,
}));
jest.mock("next-auth/react", () => ({
  signIn: jest.fn(),
  signOut: jest.fn(),
  useSession: jest.fn(),
}));

const EMAIL = "invitee@example.test";
const ROCHESTER_17 = {
  id: "ij-1",
  cityTown: "Rochester",
  legDistrict: 17,
  termId: "term-1",
  term: { label: "2026-2028" },
};
const PENFIELD = {
  id: "ij-2",
  cityTown: "Penfield",
  legDistrict: null,
  termId: "term-1",
  term: { label: "2026-2028" },
};

let finishSessionUpdate: () => void;

/** Like next-auth, `update()` reports "loading" until the session is re-read. */
function useSignedInSession() {
  const [status, setStatus] = useState("authenticated");
  const update = useCallback(async () => {
    setStatus("loading");
    await new Promise<void>((resolve) => (finishSessionUpdate = resolve));
    setStatus("authenticated");
  }, []);
  return { data: { user: { email: EMAIL } }, status, update };
}

/** Serves the invite until it is applied, then refuses it as used. */
function serveInvite(invite: {
  privilegeLevel: PrivilegeLevel;
  jurisdictions: unknown[];
}) {
  let used = false;
  const fetchMock = jest.fn((url: string) => {
    if (url.endsWith("/apply")) {
      used = true;
      return Promise.resolve(
        fetchJsonResponse({
          status: "applied",
          privilegeLevel: invite.privilegeLevel,
        }),
      );
    }
    return Promise.resolve(
      used
        ? fetchJsonResponse({ error: "This invite has already been used" }, 409)
        : fetchJsonResponse({
            invite: {
              email: EMAIL,
              customMessage: null,
              expiresAt: "2027-01-15T17:00:00.000Z",
              ...invite,
            },
          }),
    );
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const originalFetch = global.fetch;

describe("InvitePage", () => {
  beforeEach(() => {
    push.mockClear();
    jest
      .mocked(useSession)
      .mockImplementation(useSignedInSession as unknown as typeof useSession);
  });
  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
  });

  it("names a Leader's role and jurisdictions, and keeps them while the session refreshes", async () => {
    const fetchMock = serveInvite({
      privilegeLevel: PrivilegeLevel.Leader,
      jurisdictions: [ROCHESTER_17, PENFIELD],
    });
    render(<InvitePage />);

    const expectAccess = () => {
      expect(screen.getByText("Access Updated")).toBeInTheDocument();
      expect(screen.getByText("Leader")).toBeInTheDocument();
      expect(screen.getByText(/Rochester — LD 17/)).toBeInTheDocument();
      expect(
        screen.getByText(/Penfield \(all districts\)/),
      ).toBeInTheDocument();
      expect(screen.queryByText("Countywide")).not.toBeInTheDocument();
    };
    await screen.findByText("Access Updated");
    expectAccess();

    await act(async () => finishSessionUpdate());
    expectAccess();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("names an Admin's role and countywide access", async () => {
    serveInvite({ privilegeLevel: PrivilegeLevel.Admin, jurisdictions: [] });
    render(<InvitePage />);

    await screen.findByText("Access Updated");
    expect(screen.getByText("Admin")).toBeInTheDocument();
    expect(screen.getByText("Countywide")).toBeInTheDocument();
    expect(screen.queryByText("Assigned scope")).not.toBeInTheDocument();
  });

  it("claims no area for a level below Leader", async () => {
    serveInvite({
      privilegeLevel: PrivilegeLevel.ReadAccess,
      jurisdictions: [],
    });
    render(<InvitePage />);

    await screen.findByText("Access Updated");
    expect(screen.getByText("Read Access")).toBeInTheDocument();
    expect(screen.queryByText("Countywide")).not.toBeInTheDocument();
    expect(screen.queryByText("Assigned scope")).not.toBeInTheDocument();
  });

  it("goes home only when the person continues", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    serveInvite({
      privilegeLevel: PrivilegeLevel.Leader,
      jurisdictions: [ROCHESTER_17],
    });
    render(<InvitePage />);

    await screen.findByText("Access Updated");
    await act(async () => finishSessionUpdate());
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/");
  });

  it("applies nothing for a visitor who hasn't signed in", async () => {
    jest.mocked(useSession).mockReturnValue({
      data: null,
      status: "unauthenticated",
      update: jest.fn(),
    });
    const fetchMock = serveInvite({
      privilegeLevel: PrivilegeLevel.Leader,
      jurisdictions: [ROCHESTER_17],
    });
    render(<InvitePage />);

    expect(
      await screen.findByRole("button", { name: "Sign up with Google" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
