"use client";
/**
 * The shell for a task drawer: a right-hand sheet (full screen below `md`)
 * with a title bar, a scrolling body, a sticky footer, step headings and a
 * failure alert. The flow inside owns its state; this owns only layout and
 * the a11y wiring.
 *
 * ```tsx
 * <ActionDrawer open={open} onClose={close} title="Add member" description="ED 2">
 *   <ActionDrawerBody className="space-y-4">
 *     <ActionDrawerStepHeading step={1} total={3} title="Find candidate" focusOnMount />
 *     {failure && <ActionDrawerAlert title="Something went wrong">{failure}</ActionDrawerAlert>}
 *     …
 *   </ActionDrawerBody>
 *   <ActionDrawerFooter><Button>Next</Button></ActionDrawerFooter>
 * </ActionDrawer>
 * ```
 */
import * as React from "react";

import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import { cn } from "~/lib/utils";

export interface ActionDrawerProps {
  open: boolean;
  /** Escape, the close button or the overlay. */
  onClose: () => void;
  /**
   * The sheet's `h2`. Pass null for no title bar, e.g. while nothing has been
   * opened yet.
   */
  title: React.ReactNode;
  description?: React.ReactNode;
  /**
   * Radix's close hook: call `event.preventDefault()` and focus something to
   * override returning focus to the element that opened the sheet.
   */
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * Radix's open hook: call `event.preventDefault()` and focus something to
   * override focusing the first control.
   */
  onOpenAutoFocus?: (event: Event) => void;
  children?: React.ReactNode;
}

export function ActionDrawer({
  open,
  onClose,
  title,
  description,
  onCloseAutoFocus,
  onOpenAutoFocus,
  children,
}: ActionDrawerProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side="right"
        // `ToastViewport` looks for this to keep toasts off the drawer's buttons.
        data-action-drawer=""
        // A form people fill in on phones: 40px controls (at every width) instead of the compact 36px default.
        data-density="comfortable"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-none md:w-[34rem] md:max-w-[34rem]"
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={onOpenAutoFocus}
      >
        {title !== undefined && title !== null && (
          <SheetHeader className="border-b px-4 py-3 pr-12 text-left">
            <SheetTitle>{title}</SheetTitle>
            {description !== undefined && description !== null && (
              <SheetDescription>{description}</SheetDescription>
            )}
          </SheetHeader>
        )}
        {children}
      </SheetContent>
    </Sheet>
  );
}

/** `ActionDrawerBody`'s classes, for a layout that takes a class string. */
export const actionDrawerBodyClass = "flex-1 overflow-y-auto px-4 py-4";

/** The scrolling area between the title bar and the footer. */
export function ActionDrawerBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(actionDrawerBodyClass, className)} {...props} />;
}

/**
 * Sticky footer: secondary actions on the left, the primary on the right. Below `lg`
 * a toast can reach over the drawer, so the footer keeps its height clear.
 */
export function ActionDrawerFooter({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-end gap-2 border-t bg-white px-4 py-3 max-lg:pb-[calc(0.75rem+var(--toast-inset,0px))]">
      {children}
    </div>
  );
}

/**
 * A step's `h3` (the drawer title is the `h2`). With `focusOnMount`, focus
 * moves to it when the step appears, so keyboard and screen-reader users
 * land on the new step instead of a removed button.
 */
export function ActionDrawerStepHeading({
  step,
  total,
  title,
  focusOnMount,
}: {
  step: number;
  total: number;
  title: string;
  focusOnMount: boolean;
}) {
  const ref = React.useCallback(
    (el: HTMLHeadingElement | null) => {
      if (el && focusOnMount) el.focus();
    },
    [focusOnMount],
  );
  return (
    <h3
      ref={ref}
      tabIndex={-1}
      className="text-base font-semibold outline-none"
    >
      <span className="block text-xs font-normal text-slate-500">
        Step {step} of {total}
      </span>
      {title}
    </h3>
  );
}

/**
 * A failed action. Focusable (`alertRef`), so a flow can move focus here when
 * the action fails and the disabled submit button would otherwise drop focus
 * to <body>.
 */
export function ActionDrawerAlert({
  title,
  alertRef,
  children,
}: {
  title: React.ReactNode;
  alertRef?: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <Alert
      variant="destructive"
      ref={alertRef}
      tabIndex={-1}
      className="outline-none"
    >
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
