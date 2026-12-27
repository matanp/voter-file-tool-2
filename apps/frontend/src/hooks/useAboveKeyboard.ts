"use client";
import * as React from "react";

/** Shorter than any on-screen keyboard, taller than rounding or a browser bar's leftovers. */
export const MIN_KEYBOARD_PX = 100;
const TOP_GAP_PX = 8;

/**
 * Style that keeps a `fixed bottom-0` sheet above the on-screen keyboard and inside what is left
 * of the screen; undefined while no keyboard is open. The keyboard covers the page without
 * changing `bottom: 0` or `dvh`, so only `visualViewport` shows how much room it takes.
 *
 * `backdrop` is the sheet's `fixed inset-0` backdrop, null while the sheet is closed. Its height is
 * what `bottom` is measured from. `window.innerHeight` isn't: iOS Safari shrinks it when it zooms
 * in on a focused input with text under 16px.
 */
export function useAboveKeyboard(
  backdrop: HTMLElement | null,
): React.CSSProperties | undefined {
  const [room, setRoom] = React.useState<{
    bottom: number;
    maxHeight: number;
  } | null>(null);

  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!backdrop || !viewport) return;
    const measure = () => {
      const fullHeight = backdrop.getBoundingClientRect().height;
      // Pinch zoom also shrinks the visual viewport; times the scale, only a keyboard does.
      const covered = fullHeight - viewport.height * viewport.scale;
      const next =
        covered < MIN_KEYBOARD_PX
          ? null
          : {
              bottom: Math.max(
                0,
                Math.round(fullHeight - viewport.offsetTop - viewport.height),
              ),
              maxHeight: Math.round(viewport.height) - TOP_GAP_PX,
            };
      setRoom((prev) =>
        prev?.bottom === next?.bottom && prev?.maxHeight === next?.maxHeight
          ? prev
          : next,
      );
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
      setRoom(null);
    };
  }, [backdrop]);

  return room ?? undefined;
}
