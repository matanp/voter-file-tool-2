import { Fragment, type ReactNode } from "react";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Self-hosted Inter (offline-friendly; replaces next/font/google network fetch).
// Weights match the Tailwind utilities used across the app (normal/medium/semibold/bold).
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";

import "~/styles/globals.css";
import { SessionProvider } from "next-auth/react";
import { getServerSession } from "~/lib/serverSession";
import Header from "./components/header";
import { GlobalContextProvider } from "~/components/providers/GlobalContext";
import { SavedRecordSearchGuard } from "~/components/providers/SavedRecordSearchGuard";
import { VoterSearchProvider } from "~/contexts/VoterSearchContext";
import { Toaster } from "~/components/ui/toaster";
import { CSPostHogProvider } from "~/components/providers/PostHog";
import { DbConnectionBadge } from "./components/DbConnectionBadge";

export const metadata = {
  title: "Open Source Politics",
  description:
    "A comprehensive platform for political campaigns, committees, and activists to manage voter data, organize committee structures, and generate professional political documents.",
};

const RootLayout = async ({ children }: { children: ReactNode }) => {
  // The server's session is the client's starting session, so the nav and
  // privilege-gated UI render signed in on first paint and SessionProvider
  // skips its on-mount /api/auth/session fetch. SessionProvider reads this
  // prop only once: later changes reach the client through useSession's
  // update() or its refetch on window focus, not through this layout.
  const session = await getServerSession();
  return (
    <html lang="en">
      <body className="font-sans">
        <SessionProvider session={session}>
          <CSPostHogProvider>
            <GlobalContextProvider>
              <SavedRecordSearchGuard />
              <VoterSearchProvider>
                {/* <ThemeProvider
              attribute="class"
              defaultTheme="system"
              enableSystem
              disableTransitionOnChange
            > */}
                <header>
                  <Header dbBadge={<DbConnectionBadge />} />
                </header>
                <main className="min-h-screen bg-background max-sm:pb-[var(--toast-inset,0px)] font-sans antialiased">
                  {/* Works around a React bug. `children` isn't ready until
                      the script for app/error.tsx loads. React then retries the
                      element around it, and a retried <main> loses its place
                      (error #418). A Fragment retries safely, but needs a key:
                      the server drops Fragments without one. Any layout with an
                      error.tsx beside it needs this if {children} is inside an
                      element. Remove on Next 16.2+, which has the fix
                      (facebook/react#35494). */}
                  <Fragment key="page">{children}</Fragment>
                  <SpeedInsights />
                </main>
                <Toaster />
              </VoterSearchProvider>
            </GlobalContextProvider>
          </CSPostHogProvider>
        </SessionProvider>
      </body>
    </html>
  );
};

export default RootLayout;
