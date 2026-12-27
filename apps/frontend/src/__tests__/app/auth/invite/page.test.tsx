import { readFileSync } from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivilegeLevel } from "@prisma/client";
import { useSession } from "next-auth/react";
import { useCallback, useState } from "react";
import { BOUNDARY_FILE_TIMEOUT_MS } from "~/app/committees/workspace/map/useBoundaryFile";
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
  term: { label: "2026-2028", boundaryFile: null },
};
const PENFIELD = {
  id: "ij-2",
  cityTown: "Penfield",
  legDistrict: null,
  termId: "term-1",
  term: { label: "2026-2028", boundaryFile: null },
};

const BOUNDARIES = JSON.parse(
  readFileSync(
    path.join(process.cwd(), "public/boundaries/monroe-2024-01-31.json"),
    "utf8",
  ),
) as unknown;

/** Loaded files stay cached between tests, so each test names its own. */
function area(
  boundaryFile: string,
  cityTown: string,
  legDistrict: number | null,
) {
  return {
    id: `${cityTown}-${legDistrict}`,
    cityTown,
    legDistrict,
    termId: "term-1",
    term: { label: "2026-2028", boundaryFile },
  };
}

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
function serveInvite(
  invite: { privilegeLevel: PrivilegeLevel; jurisdictions: unknown[] },
  boundaries: () => Promise<unknown> = () =>
    Promise.resolve(fetchJsonResponse(BOUNDARIES)),
) {
  let used = false;
  const fetchMock = jest.fn((url: string) => {
    if (url.startsWith("/boundaries/")) return boundaries();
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

  describe("area map", () => {
    const rings = () => document.querySelectorAll("[data-invite-area-ring]");
    const filled = () =>
      [...document.querySelectorAll("[data-invite-area]")].map((el) =>
        el.getAttribute("data-invite-area"),
      );
    const expectNoBanner = () => {
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      expect(screen.queryByTestId("invite-map-loading")).not.toBeInTheDocument();
    };
    const expectTextAndContinue = () => {
      expect(screen.getByText("Access Updated")).toBeInTheDocument();
      expect(screen.getByText(/ROCHESTER — LD 17/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    };

    it("fills in each of a Leader's areas and names them", async () => {
      const fetchMock = serveInvite({
        privilegeLevel: PrivilegeLevel.Leader,
        jurisdictions: [
          area("several.json", "PENFIELD", null),
          area("several.json", "ROCHESTER", 17),
        ],
      });
      render(<InvitePage />);

      expect(
        await screen.findByRole("img", {
          name: "Map showing Penfield, Rochester LD 17",
        }),
      ).toBeInTheDocument();
      expect(filled()).toEqual(["PENFIELD-null", "ROCHESTER-17"]);
      expect(rings()).toHaveLength(0);
      expect(fetchMock).toHaveBeenCalledWith(
        "/boundaries/several.json",
        expect.anything(),
      );
      expectTextAndContinue();
    });

    it("rings an area too thin to see", async () => {
      serveInvite({
        privilegeLevel: PrivilegeLevel.Leader,
        jurisdictions: [
          area("thin.json", "ROCHESTER", 4),
          area("thin.json", "ROCHESTER", 17),
        ],
      });
      render(<InvitePage />);

      await screen.findByRole("img");
      expect(rings()).toHaveLength(1);
      expect(rings()[0]).toHaveAttribute("data-invite-area-ring", "ROCHESTER-4");
    });

    it("lays the map out for the size it has on a phone", async () => {
      const original = global.ResizeObserver;
      global.ResizeObserver = class {
        constructor(private callback: ResizeObserverCallback) {}
        observe() {
          this.callback(
            [
              { contentRect: { width: 356, height: 200 } },
            ] as ResizeObserverEntry[],
            this as unknown as ResizeObserver,
          );
        }
        unobserve() {
          return undefined;
        }
        disconnect() {
          return undefined;
        }
      };
      try {
        serveInvite({
          privilegeLevel: PrivilegeLevel.Leader,
          jurisdictions: [
            area("phone.json", "HAMLIN", null),
            area("phone.json", "MENDON", null),
          ],
        });
        render(<InvitePage />);

        const map = await screen.findByRole("img");
        const [, , width, height] = map
          .getAttribute("viewBox")!
          .split(" ")
          .map(Number);
        expect(width! / height!).toBeCloseTo(356 / 200);
        expect(screen.getByText("Hamlin")).toBeInTheDocument();
        expect(screen.getByText("Mendon")).toBeInTheDocument();
      } finally {
        global.ResizeObserver = original;
      }
    });

    it("holds space while the map loads, then closes up when it stalls", async () => {
      jest.useFakeTimers();
      serveInvite(
        {
          privilegeLevel: PrivilegeLevel.Leader,
          jurisdictions: [area("stalled.json", "ROCHESTER", 17)],
        },
        () => new Promise(() => undefined),
      );
      render(<InvitePage />);

      await screen.findByText("Access Updated");
      expect(screen.getByTestId("invite-map-loading")).toBeInTheDocument();
      expectTextAndContinue();

      await act(async () =>
        jest.advanceTimersByTimeAsync(BOUNDARY_FILE_TIMEOUT_MS),
      );
      expectNoBanner();
      expectTextAndContinue();
    });

    it.each([
      ["is missing", "missing.json", { error: "Not found" }, 404],
      ["isn't a boundary file", "broken.json", { towns: {} }, 200],
    ])("shows no map when the file %s", async (_, name, body, status) => {
      serveInvite(
        {
          privilegeLevel: PrivilegeLevel.Leader,
          jurisdictions: [area(name, "ROCHESTER", 17)],
        },
        () => Promise.resolve(fetchJsonResponse(body, status)),
      );
      render(<InvitePage />);

      await screen.findByText("Access Updated");
      await waitFor(expectNoBanner);
      expectTextAndContinue();
    });

    it("shows no map when the file lacks one of the areas", async () => {
      serveInvite({
        privilegeLevel: PrivilegeLevel.Leader,
        jurisdictions: [
          area("partial.json", "ROCHESTER", 17),
          area("partial.json", "ROCHESTER", 99),
        ],
      });
      render(<InvitePage />);

      await screen.findByText("Access Updated");
      await waitFor(expectNoBanner);
      expectTextAndContinue();
    });

    it.each([
      ["a Leader whose term has no file", PrivilegeLevel.Leader, [ROCHESTER_17]],
      ["an Admin", PrivilegeLevel.Admin, []],
      [
        "an Admin whose invite names an area",
        PrivilegeLevel.Admin,
        [area("admin.json", "ROCHESTER", 17)],
      ],
    ])("loads no map for %s", async (_, privilegeLevel, jurisdictions) => {
      const fetchMock = serveInvite({ privilegeLevel, jurisdictions });
      render(<InvitePage />);

      await screen.findByText("Access Updated");
      expectNoBanner();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
