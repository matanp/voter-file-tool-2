import { act } from "@testing-library/react";

/** Holds Radix popovers far above the screen, where they mount, until `layout.parked` is false. */
export function parkPopovers() {
  const layout = { parked: true };
  jest
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      return this.hasAttribute("data-side") && layout.parked
        ? new DOMRect(0, -900, 200, 300)
        : new DOMRect(0, 0, 200, 0);
    });
  return layout;
}

export const frames = (count: number) =>
  act(async () => {
    for (let i = 0; i < count; i++)
      await new Promise((done) => requestAnimationFrame(done));
  });

/** Gives popovers a closing animation, so Radix keeps a closed one mounted, as a browser does. */
export function animatePopovers() {
  const real = window.getComputedStyle.bind(window);
  jest.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
    const style = real(el, pseudo);
    if (el.hasAttribute("data-side"))
      Object.defineProperty(style, "animationName", {
        value: el.getAttribute("data-state") === "open" ? "enter" : "exit",
      });
    return style;
  });
}
