import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";

const statusPanelVariants = cva("mx-auto w-full max-w-md text-center", {
  variants: {
    size: {
      /** A whole page's message: denied, sign-in needed, 404, error. */
      page: "px-4 py-16 sm:py-24",
      /** An empty region inside a page, such as an empty list. */
      section: "px-4 py-8",
    },
  },
  defaultVariants: { size: "page" },
});

const iconToneClasses = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-bg text-info-fg",
  warning: "bg-warning-bg text-warning-fg",
  danger: "bg-danger-bg text-danger-fg",
} as const;

export type StatusPanelTone = keyof typeof iconToneClasses;

export interface StatusPanelProps
  extends VariantProps<typeof statusPanelVariants> {
  title: string;
  /** One or two short sentences: what happened, then what to do about it. */
  children?: React.ReactNode;
  icon?: LucideIcon;
  /** Colour of the icon disc. Use `danger` only for real failures, not for "you can't see this". */
  tone?: StatusPanelTone;
  /** Buttons or links. The first one is the way forward. */
  action?: React.ReactNode;
  /**
   * The page's own heading level. A `page` panel replaces the page, so it is the `h1`;
   * a `section` panel sits under the page's heading.
   */
  headingLevel?: "h1" | "h2" | "h3";
  /** Id for the heading, for focus or `aria-labelledby`. */
  headingId?: string;
  /** Live-region role, for panels that appear after the page has loaded. */
  role?: "status" | "alert";
  className?: string;
}

/**
 * The app's one way to say "nothing here", "you can't see this", "sign in", "not
 * found" or "something broke": a centred block with an icon, a title, a sentence
 * of explanation and the way forward.
 */
export function StatusPanel({
  title,
  children,
  icon: Icon,
  tone = "neutral",
  action,
  size,
  headingLevel,
  headingId,
  role,
  className,
}: StatusPanelProps) {
  const Heading = headingLevel ?? (size === "section" ? "h2" : "h1");
  const isPage = size !== "section";
  return (
    <div className={cn(statusPanelVariants({ size }), className)} role={role}>
      {Icon && (
        <div
          className={cn(
            "mx-auto mb-4 flex items-center justify-center rounded-full",
            isPage ? "h-12 w-12" : "h-10 w-10",
            iconToneClasses[tone],
          )}
        >
          <Icon className={isPage ? "h-6 w-6" : "h-5 w-5"} aria-hidden />
        </div>
      )}
      <Heading
        id={headingId}
        className={cn(
          "font-semibold text-foreground",
          isPage ? "text-lg" : "text-base",
        )}
      >
        {title}
      </Heading>
      {children && (
        <div className="mt-1 text-sm text-muted-foreground">{children}</div>
      )}
      {action && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {action}
        </div>
      )}
    </div>
  );
}

/** The usual way out of a page-level panel. */
export function GoHomeButton() {
  return (
    <Button variant="outline" asChild>
      <Link href="/">Go to home</Link>
    </Button>
  );
}
