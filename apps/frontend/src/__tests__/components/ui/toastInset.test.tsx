/**
 * While a toast shows, the Toaster publishes its height as --toast-inset so phone
 * layouts can keep whatever it covers reachable (ui-makeover/06). Its own file: the
 * toast store is module-level, and a fresh module per file means no toast from
 * another test is still listed.
 */
import React from "react";
import { act, render, screen } from "@testing-library/react";

import { TOAST_INSET_VAR, Toaster } from "~/components/ui/toaster";
import { toast } from "~/components/ui/use-toast";

// jsdom lays nothing out; give the toast area a height.
function toastAreaHeight(height: number) {
  return jest
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return DOMRect.fromRect({ height: this.tagName === "OL" ? height : 0 });
    });
}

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
  expect(inset()).toBe("");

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
