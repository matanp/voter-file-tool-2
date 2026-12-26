/** Frames to wait for the position before going ahead anyway, about half a second. */
const MAX_FRAMES = 30;
/** How close above or below its anchor a placed popover sits: Radix's side offset is 4px. */
const NEAR_PX = 24;

/**
 * For a Radix popover's `onOpenAutoFocus`: stops Radix's focus, waits until the
 * popover sits beside `anchor`, then calls `then` with it.
 *
 * Radix mounts a popover far above the screen and moves it into place a moment
 * later. With the page pinch-zoomed, Chrome pans the view to anything focused
 * or scrolled into view up there, and doesn't pan back. So whatever goes in the
 * popover that takes the focus or scrolls, such as a search box or a cmdk list,
 * waits for this, and focuses with `preventScroll`.
 */
export function whenPlaced(
  event: Event,
  anchor: HTMLElement | null,
  then: (content: HTMLElement) => void,
): void {
  event.preventDefault();
  const content = event.currentTarget as HTMLElement;
  let frames = 0;
  const check = () => {
    if (isBeside(content, anchor) || frames++ >= MAX_FRAMES) then(content);
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

function isBeside(content: HTMLElement, anchor: HTMLElement | null): boolean {
  if (!anchor) return true;
  const c = content.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  return (
    Math.min(Math.abs(c.top - a.bottom), Math.abs(a.top - c.bottom)) <= NEAR_PX
  );
}
