/**
 * A toast can sit over an open ActionDrawer's overlay. Clicking the toast must reach it,
 * not close the drawer.
 */
import React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ActionDrawer, ActionDrawerFooter } from "~/components/ui/action-drawer";
import { ToastAction } from "~/components/ui/toast";
import { Toaster } from "~/components/ui/toaster";
import { toast } from "~/components/ui/use-toast";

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
