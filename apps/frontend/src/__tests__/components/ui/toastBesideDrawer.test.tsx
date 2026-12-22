/**
 * An open ActionDrawer moves toasts to the bottom left, off its buttons. jsdom applies
 * no Tailwind, so this checks that the selector in the toast area's classes finds an
 * open drawer, and only an open one.
 */
import React from "react";
import { render, screen } from "@testing-library/react";

import { ActionDrawer, ActionDrawerFooter } from "~/components/ui/action-drawer";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { Toaster } from "~/components/ui/toaster";

function drawerSelector() {
  const viewport = document.querySelector("ol");
  const match = /body:has\((.+?)\)_&\]:left-0/.exec(viewport?.className ?? "");
  if (!match?.[1]) throw new Error("the toast area has no drawer rule");
  return match[1];
}

const drawer = (open: boolean) => (
  <>
    <ActionDrawer open={open} onClose={jest.fn()} title="Sign-in sheet">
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
