"use client";

import {
  createContext,
  useCallback,
  useContext,
  useTransition,
  type ComponentProps,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const NavigateContext = createContext<((href: string) => void) | null>(null);

/**
 * Shows a bar along the top of the window while a `ProgressLink` is opening its
 * page. It lives in the root layout so the bar outlasts a link that unmounts
 * when clicked, such as one in the phone menu.
 */
export function RouteProgressProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const navigate = useCallback(
    // The transition stays pending until the new page, or its loading.tsx, is on screen.
    (href: string) => startTransition(() => router.push(href)),
    [router],
  );
  return (
    <NavigateContext.Provider value={navigate}>
      {isPending && (
        <div
          role="progressbar"
          aria-label="Loading page"
          className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left animate-route-progress bg-primary motion-reduce:animate-none"
        />
      )}
      {children}
    </NavigateContext.Provider>
  );
}

/** `router.push` that shows the route progress bar, for a button that opens a page. */
export function useProgressNavigate(): (href: string) => void {
  const router = useRouter();
  const navigate = useContext(NavigateContext);
  return navigate ?? ((href) => router.push(href));
}

type ProgressLinkProps = Omit<
  ComponentProps<typeof Link>,
  "href" | "replace" | "scroll" | "onNavigate"
> & { href: string };

/** A Next `Link` that shows the route progress bar while its page loads. */
export function ProgressLink({ href, ...props }: ProgressLinkProps) {
  const navigate = useContext(NavigateContext);
  return (
    <Link
      href={href}
      onNavigate={
        navigate
          ? (event) => {
              event.preventDefault();
              navigate(href);
            }
          : undefined
      }
      {...props}
    />
  );
}
