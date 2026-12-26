/**
 * The look the shared form controls have in common: full width, one height,
 * border and text size, and a blue-600 focus ring. Text is 16px below `md`,
 * because iOS Safari zooms the page into a focused field with smaller text.
 */
export const CONTROL_CLASS =
  "h-[var(--control-h)] w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-base font-normal text-slate-950 md:text-sm hover:bg-white hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-0 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 disabled:opacity-100 aria-[invalid=true]:border-danger-solid";

/** The ring alone, for small buttons that sit inside or beside a control. */
export const CONTROL_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-0";
