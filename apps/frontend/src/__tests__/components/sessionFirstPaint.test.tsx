/**
 * First paint with the server's session: the root layout passes the server
 * session to `SessionProvider`, so the server HTML (what paints before
 * hydration) already has the signed-in nav and the right acting privilege: no
 * Sign In button swapped for the profile, no Admin tab or member search
 * appearing a moment later. With a session passed in, next-auth's provider
 * starts as loaded and skips its on-mount /api/auth/session fetch.
 *
 * `next-auth/react` is ESM-only, so it's replaced here by a provider with the
 * same contract: a passed session is the loaded session.
 */
import React, { useContext } from "react";
import { renderToString } from "react-dom/server";
import { PrivilegeLevel } from "@prisma/client";
import type { Session } from "next-auth";

import Header from "~/app/components/header";
import {
  GlobalContext,
  GlobalContextProvider,
} from "~/components/providers/GlobalContext";
import { hasPrivilegeFor } from "~/lib/utils";
import type * as UtilsModule from "~/lib/utils";
import { mockAuthSession } from "~/__tests__/utils/mocks";
import { createMockSession } from "~/__tests__/utils/testUtils";

jest.mock("next-auth/react", () => {
  const { createContext, createElement, useContext: use } =
    jest.requireActual<typeof React>("react");
  const SessionContext = createContext<Session | null | undefined>(undefined);
  return {
    SessionProvider: ({
      session,
      children,
    }: {
      session?: Session | null;
      children: React.ReactNode;
    }) => createElement(SessionContext.Provider, { value: session }, children),
    useSession: () => {
      const session = use(SessionContext);
      if (session === undefined) return { data: undefined, status: "loading" };
      if (session === null) return { data: null, status: "unauthenticated" };
      return { data: session, status: "authenticated" };
    },
    signIn: jest.fn(),
    signOut: jest.fn(),
  };
});

jest.mock("@vercel/speed-insights/next", () => ({ SpeedInsights: () => null }));
jest.mock("~/app/components/DbConnectionBadge", () => ({ DbConnectionBadge: () => null }));
jest.mock("~/components/providers/PostHog", () => ({
  CSPostHogProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("next/navigation", () => ({
  usePathname: () => "/committees",
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

// Imported after the mocks it depends on. `~/auth` is mocked in jest.setup.ts.
import { SessionProvider } from "next-auth/react";
import RootLayout from "~/app/layout";

function session(privilegeLevel: PrivilegeLevel): Session {
  return createMockSession({ privilegeLevel, user: { privilegeLevel } });
}

/** Depth-first search of an element tree for the first element of `type`. */
function findElement(
  node: React.ReactNode,
  type: React.ElementType,
): React.ReactElement<Record<string, unknown>> | undefined {
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return undefined;
  }
  if (node.type === type) {
    return node as React.ReactElement<Record<string, unknown>>;
  }
  for (const child of React.Children.toArray(node.props.children)) {
    const found = findElement(child, type);
    if (found) return found;
  }
  return undefined;
}

/** Stands in for privilege-gated page UI, such as the workspace's member search. */
function ActingPrivilege() {
  const { actingPrivilege } = useContext(GlobalContext);
  return <p data-testid="acting-privilege">{actingPrivilege}</p>;
}

/** The server HTML: rendered without running any effect. */
function firstPaint(serverSession: Session | null): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = renderToString(
    <SessionProvider session={serverSession}>
      <GlobalContextProvider>
        <Header />
        <ActingPrivilege />
      </GlobalContextProvider>
    </SessionProvider>,
  );
  return container;
}

const paintedActingPrivilege = (html: HTMLElement) =>
  html.querySelector('[data-testid="acting-privilege"]')?.textContent;
const navLinks = (html: HTMLElement) =>
  Array.from(html.querySelectorAll("a")).map((a) => a.textContent);

beforeEach(() => {
  jest
    .mocked(hasPrivilegeFor)
    .mockImplementation(
      jest.requireActual<typeof UtilsModule>("~/lib/utils").hasPrivilegeFor,
    );
});

describe("first paint with the server's session", () => {
  it("passes the server session to SessionProvider", async () => {
    const admin = session(PrivilegeLevel.Admin);
    mockAuthSession(admin);

    const provider = findElement(
      await RootLayout({ children: null }),
      SessionProvider,
    );

    expect(provider?.props.session).toBe(admin);
  });

  it("paints an Admin's nav and acting privilege before hydration", () => {
    const html = firstPaint(session(PrivilegeLevel.Admin));

    expect(paintedActingPrivilege(html)).toBe("Admin");
    expect(navLinks(html)).toContain("Admin");
    expect(html.textContent).not.toMatch(/sign in/i);
  });

  it("paints a Leader as Leader, so Leader-only UI doesn't mount late", () => {
    const html = firstPaint(session(PrivilegeLevel.Leader));

    expect(paintedActingPrivilege(html)).toBe("Leader");
    expect(navLinks(html)).not.toContain("Admin");
  });

  it("paints Sign In for a signed-out visitor", () => {
    const html = firstPaint(null);

    expect(paintedActingPrivilege(html)).toBe("ReadAccess");
    expect(html.textContent).toMatch(/sign in/i);
  });
});
