/**
 * The shared status surfaces (ui-makeover/06): StatusPanel's heading levels, the
 * error boundaries never showing raw error text, and the toast variants.
 */
import React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Lock } from "lucide-react";

import { StatusPanel } from "~/components/ui/status-panel";
import RouteError from "~/app/error";
import AuthErrorPage from "~/app/error/page";
import { TOAST_INSET_VAR, Toaster } from "~/components/ui/toaster";
import { toast } from "~/components/ui/use-toast";

jest.mock("posthog-js", () => ({ captureException: jest.fn() }));

let mockErrorCode: string | null = null;
jest.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: () => mockErrorCode }),
}));

describe("StatusPanel", () => {
  it("is the page's h1 by default, with its body and action", () => {
    render(
      <StatusPanel icon={Lock} title="Nothing here" action={<button>Go</button>}>
        Explanation.
      </StatusPanel>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Nothing here" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Explanation.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go" })).toBeInTheDocument();
  });

  it("defaults to an h2 as a section and honours an explicit level and role", () => {
    const { rerender } = render(<StatusPanel size="section" title="Empty" />);
    expect(screen.getByRole("heading", { level: 2, name: "Empty" })).toBeInTheDocument();

    rerender(
      <StatusPanel size="section" headingLevel="h3" role="status" title="Empty" />,
    );
    expect(screen.getByRole("heading", { level: 3, name: "Empty" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});

describe("app/error.tsx", () => {
  it("never shows the error's message, only the digest, and retries", async () => {
    const reset = jest.fn();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(
      new Error("prisma.committeeList.findMany() connection pool timeout"),
      { digest: "abc123" },
    );
    render(<RouteError error={error} reset={reset} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByText(/prisma/)).not.toBeInTheDocument();
    expect(screen.getByText("abc123")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("/error (Auth.js sign-in errors)", () => {
  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it.each([
    ["Verification", /expired or has already been used/],
    ["AccessDenied", /accepting an invitation/],
    ["SomethingNew", /Sign-in could not be completed/],
  ])("explains %s without echoing the code", (code, message) => {
    mockErrorCode = code;
    render(<AuthErrorPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Sign-in didn't work",
    );
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(code))).not.toBeInTheDocument();
  });
});

describe("Toaster", () => {
  it("renders a success toast with a labelled close button", async () => {
    render(<Toaster />);
    act(() => {
      toast({ variant: "success", title: "Report queued", description: "Soon." });
    });

    expect(await screen.findByText("Report queued")).toBeInTheDocument();
    expect(screen.getByText("Soon.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dismiss notification" }),
    ).toBeInTheDocument();
  });

  it("marks destructive toasts so they read as errors", async () => {
    render(<Toaster />);
    act(() => {
      toast({ variant: "destructive", title: "Couldn't save the term" });
    });

    const title = await screen.findByText("Couldn't save the term");
    expect(title.closest("li")).toHaveClass("destructive");
  });

  describe("how long toasts stay", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const openState = (title: string) =>
      screen.queryByText(title)?.closest("li")?.getAttribute("data-state");

    it("closes a success toast after about four seconds", () => {
      render(<Toaster />);
      act(() => {
        toast({ variant: "success", title: "Member added" });
      });
      expect(openState("Member added")).toBe("open");

      act(() => jest.advanceTimersByTime(4100));
      expect(openState("Member added")).not.toBe("open");
    });

    it("keeps an error up until it is dismissed", () => {
      render(<Toaster />);
      act(() => {
        toast({ variant: "destructive", title: "Couldn't add the member" });
      });

      act(() => jest.advanceTimersByTime(10 * 60 * 1000));
      expect(openState("Couldn't add the member")).toBe("open");
    });
  });

  describe("reserving space for the toast", () => {
    // jsdom lays nothing out; give the toast area a height.
    const toastAreaHeight = (height: number) =>
      jest
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: HTMLElement) {
          return DOMRect.fromRect({ height: this.tagName === "OL" ? height : 0 });
        });
    const inset = () =>
      document.documentElement.style.getPropertyValue(TOAST_INSET_VAR);

    afterEach(() => {
      jest.restoreAllMocks();
      jest.useRealTimers();
    });

    it("publishes the toast area's height while a toast shows, and clears it after it has gone", async () => {
      jest.useFakeTimers();
      toastAreaHeight(84.2);
      render(<Toaster />);
      act(() => {
        toast({ variant: "destructive", title: "Couldn't add the office name" });
      });
      expect(inset()).toBe("85px");

      await act(async () => {
        screen.getByRole("button", { name: "Dismiss notification" }).click();
      });
      // Still reserved while the dismissed toast fades out...
      expect(inset()).toBe("85px");
      // ...and released once it has been removed.
      act(() => jest.advanceTimersByTime(1100));
      expect(inset()).toBe("");
    });
  });
});
