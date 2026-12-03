import React from "react";

type DefaultPageHeaderProps = {
  variant?: "default";
  title: string;
  description?: React.ReactNode;
};

type CompactPageHeaderProps = {
  /**
   * A one-line bar for dense pages: title, a `·`-joined stat line, and actions
   * on the right. It draws its own bottom border and padding, so put it flush
   * at the top of a full-width page.
   */
  variant: "compact";
  title: string;
  /** Stat line parts, joined with " · ". Null, false and "" parts are skipped. */
  stats?: ReadonlyArray<React.ReactNode>;
  /** Announce stat changes to screen readers (counts that load or refresh). */
  liveStats?: boolean;
  /** Right-hand slot, e.g. small outline buttons. */
  actions?: React.ReactNode;
};

export type PageHeaderProps = DefaultPageHeaderProps | CompactPageHeaderProps;

/**
 * Page title block.
 *
 * - Default: the member-facing title and description. Owns the spacing between
 *   itself and the page content, so call sites should not add their own margin.
 * - `variant="compact"`: `<PageHeader variant="compact" title="Committees"
 *   stats={[term, "12 committees", pending > 0 && "3 pending"]} actions={…} />`.
 */
export function PageHeader(props: PageHeaderProps) {
  if (props.variant === "compact") {
    return <CompactPageHeader {...props} />;
  }
  const { title, description } = props;
  return (
    <div className="mb-6">
      <h1 className="primary-header">{title}</h1>
      {description ? (
        <p className="text-muted-foreground mt-2">{description}</p>
      ) : null}
    </div>
  );
}

function CompactPageHeader({
  title,
  stats,
  liveStats = false,
  actions,
}: CompactPageHeaderProps) {
  const parts = (stats ?? []).filter(
    (part) =>
      part !== null && part !== undefined && part !== false && part !== "",
  );
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold leading-tight">{title}</h1>
        {/* A live region must exist before its content changes, so it renders even while empty. */}
        {(parts.length > 0 || liveStats) && (
          <p
            className="text-xs text-slate-500"
            aria-live={liveStats ? "polite" : undefined}
          >
            {parts.map((part, i) => (
              <React.Fragment key={i}>
                {i > 0 && " · "}
                {part}
              </React.Fragment>
            ))}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
