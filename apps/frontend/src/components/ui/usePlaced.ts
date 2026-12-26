import * as React from "react";

/** Frames to wait for the position before going ahead anyway, about half a second. */
const MAX_FRAMES = 30;
/** How close above or below its anchor a placed popover sits: the side offsets here are 4 to 6px. */
const NEAR_PX = 24;

interface Measurable {
  getBoundingClientRect(): DOMRect;
}

/**
 * Whether an open Radix popover sits beside its anchor yet. False until then,
 * and again as soon as it closes.
 *
 * Radix mounts a popover far above the screen and moves it into place a moment
 * later. With the page pinch-zoomed, Chrome pans the view to anything focused
 * or scrolled into view up there, and doesn't pan back. So whatever takes the
 * focus or scrolls, such as a search box or a cmdk list, waits for this, and
 * focuses with `preventScroll`. The popover's `onOpenAutoFocus` has to prevent
 * Radix's own focus.
 *
 * It follows `open`, not `onOpenAutoFocus`, which Radix doesn't call when a
 * popover opens again before its closing animation has ended.
 */
export function usePlaced(
  open: boolean,
  content: React.RefObject<HTMLElement | null>,
  anchor: React.RefObject<Measurable | null>,
): boolean {
  const [placed, setPlaced] = React.useState(false);
  const refs = React.useRef({ content, anchor });
  refs.current = { content, anchor };

  React.useEffect(() => {
    if (!open) return;
    let frames = 0;
    let request = requestAnimationFrame(function check() {
      const { content, anchor } = refs.current;
      if (isBeside(content.current, anchor.current) || frames++ >= MAX_FRAMES)
        setPlaced(true);
      else request = requestAnimationFrame(check);
    });
    return () => {
      cancelAnimationFrame(request);
      setPlaced(false);
    };
  }, [open]);

  return open && placed;
}

function isBeside(
  content: HTMLElement | null,
  anchor: Measurable | null,
): boolean {
  if (!content) return false;
  if (!anchor) return true;
  const c = content.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  return (
    Math.min(Math.abs(c.top - a.bottom), Math.abs(a.top - c.bottom)) <= NEAR_PX
  );
}
