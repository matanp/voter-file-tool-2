/**
 * An open ActionDrawer moves toasts to the bottom left, off its buttons, and they stay
 * usable there. jsdom applies no Tailwind, so the position is checked through the
 * selector in the toast area's classes: it finds an open drawer, and only an open one.
 */
import React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ActionDrawer, ActionDrawerFooter } from "~/components/ui/action-drawer";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { ToastAction } from "~/components/ui/toast";
import { Toaster } from "~/components/ui/toaster";
import { toast } from "~/components/ui/use-toast";

function drawerSelector() {
  const viewport = document.querySelector("ol");
  const match = /body:has\((.+?)\)_&\]:left-0/.exec(viewport?.className ?? "");
  if (!match?.[1]) throw new Error("the toast area has no drawer rule");
  return match[1];
}

const drawer = (open: boolean, onClose = jest.fn()) => (
  <>
    <ActionDrawer open={open} onClose={onClose} title="Sign-in sheet">
      <ActionDrawerFooter>
        <button type="button">Generate</button>
      </ActionDrawerFooter>
    </ActionDrawer>
    <Toaster />
  </>
);

it("matches an ActionDrawer while it is open", () => {
  const { rerender } = render(drawer(false));
  expect(document.querySelector(drawerSelector())).toBeNull();

  rerender(drawer(true));
  expect(document.querySelector(drawerSelector())).toBe(
    screen.getByRole("dialog"),
  );

  rerender(drawer(false));
  expect(document.querySelector(drawerSelector())).toBeNull();
});

it("ignores a sheet that isn't an ActionDrawer", () => {
  render(
    <>
      <Sheet open>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Voter details</SheetTitle>
        </SheetContent>
      </Sheet>
      <Toaster />
    </>,
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(document.querySelector(drawerSelector())).toBeNull();
});

it("keeps a toast that was already showing usable when a drawer opens", async () => {
  const user = userEvent.setup();
  const onClose = jest.fn();
  const onAction = jest.fn();
  const { rerender } = render(drawer(false, onClose));
  act(() => {
    toast({
      description: "Sign-in sheet generated successfully!",
      duration: Infinity,
      action: (
        <ToastAction altText="Find it on the Reports page" onClick={onAction}>
          Open
        </ToastAction>
      ),
    });
  });
  rerender(drawer(true, onClose));

  // The open drawer hides the rest of the page from the accessibility tree.
  // user-event refuses to click where pointer events are off.
  await user.click(screen.getByRole("button", { name: "Open", hidden: true }));
  expect(onAction).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

it("dismisses a toast that was already showing without closing the drawer", async () => {
  const user = userEvent.setup();
  const onClose = jest.fn();
  const { rerender } = render(drawer(false, onClose));
  act(() => {
    toast({ variant: "destructive", title: "Couldn't generate the report" });
  });
  rerender(drawer(true, onClose));

  await user.click(
    screen.getByRole("button", { name: "Dismiss notification", hidden: true }),
  );
  expect(screen.queryByText("Couldn't generate the report")).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});
