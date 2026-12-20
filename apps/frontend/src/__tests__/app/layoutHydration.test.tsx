/**
 * Next gives the root layout `children` that aren't ready until the script for
 * `app/error.tsx` loads. If React hydrates first, it pauses and retries the
 * element around them. In the React that Next 15 bundles, a retried host element
 * loses its place in the server HTML and hydration fails (#418), so the layout
 * keeps a keyed Fragment between `<main>` and the page. Fixed by
 * facebook/react#35494, in Next 16.2: once the Fragment goes, delete the second
 * test and keep the first.
 *
 * Hydrates with Next's bundled React, which is what runs in the browser: the
 * `react-dom` in package.json is older and doesn't retry here.
 */
import React, { Fragment } from "react";
import type * as ReactDOMClient from "react-dom/client";
import { renderToString } from "react-dom/server";

jest.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));
jest.mock("@vercel/speed-insights/next", () => ({ SpeedInsights: () => null }));
jest.mock("~/app/components/DbConnectionBadge", () => ({
  DbConnectionBadge: () => null,
}));
jest.mock("~/components/providers/PostHog", () => ({
  CSPostHogProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import RootLayout from "~/app/layout";

const { startTransition } = jest.requireActual<typeof React>(
  "next/dist/compiled/react",
);
const { hydrateRoot } = jest.requireActual<typeof ReactDOMClient>(
  "next/dist/compiled/react-dom/client",
);

type Parent = React.ReactElement<{ children?: React.ReactNode }>;

function findElement(
  node: React.ReactNode,
  type: React.ElementType,
): Parent | undefined {
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return undefined;
  }
  if (node.type === type) return node;
  for (const child of [node.props.children].flat()) {
    const found = findElement(child, type);
    if (found) return found;
  }
  return undefined;
}

/** The layout's own `<main>`, around `page`. */
async function layoutMain(page: React.ReactNode): Promise<Parent> {
  const main = findElement(await RootLayout({ children: page }), "main");
  if (!main) throw new Error("The root layout has no <main>");
  return main;
}

/**
 * `page` as Next hands it over before the `error.tsx` script loads: a lazy node
 * that is pending on the first render and ready by the next microtask.
 * `React.lazy` takes longer to settle, and then React starts over instead of
 * retrying. `then` never calls back, so if React waits on it the test times out.
 */
function notReady(page: React.ReactNode): React.ReactNode {
  const chunk = { status: "pending", then: () => undefined };
  return {
    $$typeof: Symbol.for("react.lazy"),
    _payload: chunk,
    _init: () => {
      if (chunk.status === "fulfilled") return page;
      queueMicrotask(() => (chunk.status = "fulfilled"));
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- how a lazy node suspends
      throw chunk;
    },
  } as unknown as React.ReactNode;
}

describe("hydrating the root layout before its children are ready", () => {
  it("keeps the server HTML", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(await layoutMain(<p>The page</p>));
    const serverPage = container.querySelector("p");
    const onRecoverableError = jest.fn();

    // In a transition, as Next does it: outside one React doesn't retry, which
    // hides the bug. No `act`: it runs React's next step before the page is
    // ready, and the test times out.
    const hydratedPage = await new Promise<HTMLElement | null>((resolve) => {
      void layoutMain(notReady(<p ref={resolve}>The page</p>)).then((main) =>
        startTransition(() => {
          hydrateRoot(container, main, { onRecoverableError });
        }),
      );
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(hydratedPage).toBe(serverPage);
  });

  it("keys the Fragment, so the server sends it to the browser", async () => {
    const page = <p>The page</p>;
    const fragment = findElement(await layoutMain(page), Fragment);

    expect(fragment?.props.children).toBe(page);
    expect(fragment?.key).toBeTruthy();
  });
});
