"use client";
import * as React from "react";

/** Shorter than any on-screen keyboard, taller than rounding or a browser bar's leftovers. */
const MIN_KEYBOARD_PX = 100;
const TOP_GAP_PX = 8;

/**
 * Style that keeps a `fixed bottom-0` sheet above the on-screen keyboard and inside what is left
 * of the screen; undefined while no keyboard is open. The keyboard covers the page without
 * changing `bottom: 0` or `dvh`, so only `visualViewport` shows how much room it takes.
 */
export function useAboveKeyboard(
  active: boolean,
): React.CSSProperties | undefined {
  const [room, setRoom] = React.useState<{
    bottom: number;
    maxHeight: number;
  } | null>(null);

  React.useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const measure = () => {
      // Pinch zoom also shrinks the visual viewport; times the scale, only a keyboard does.
      const covered = window.innerHeight - viewport.height * viewport.scale;
      const next =
        covered < MIN_KEYBOARD_PX
          ? null
          : {
              bottom: Math.max(
                0,
                Math.round(
                  window.innerHeight - viewport.offsetTop - viewport.height,
                ),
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
  }, [active]);

  return room ?? undefined;
}
