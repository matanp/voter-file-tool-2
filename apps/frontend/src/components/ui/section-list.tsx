import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { ProgressLink } from "~/components/ui/route-progress";
import { cn } from "~/lib/utils";

/** The titled row lists of the signed-in home and the Admin home. */

const ROW = "flex min-h-10 items-center gap-3 px-3 py-2 text-sm";
export const LINK_ROW = cn(
  ROW,
  "hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
);

export function Section({
  id,
  title,
  link,
  className = "mt-6",
  children,
}: {
  id: string;
  title: string;
  /** `srLabel` finishes the link's name for screen readers, e.g. "View all" + "committees". */
  link?: { href: string; label: string; srLabel?: string };
  /** The section's outer spacing. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {link && (
          <ProgressLink
            href={link.href}
            className="inline-flex items-center gap-0.5 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {link.label}
            {link.srLabel && <span className="sr-only"> {link.srLabel}</span>}
            <ChevronRight className="h-3 w-3" aria-hidden />
          </ProgressLink>
        )}
      </div>
      {children}
    </section>
  );
}

/** A one-line note in the same frame as a row list, for an empty list. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border bg-white px-3 py-3 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** The trailing arrow on a row that opens another page. */
export function RowChevron() {
  return (
    <ChevronRight
      className="h-4 w-4 shrink-0 text-muted-foreground"
      aria-hidden
    />
  );
}

export function RowList({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y overflow-hidden rounded-md border bg-white">
      {children}
    </ul>
  );
}
