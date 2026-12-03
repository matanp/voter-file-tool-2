// Helpers for design-critique capture flows (run by run-frontend's driver.mjs --steps).

// A cold dev server compiles a route on first hit (30 s+); Playwright's default 30 s timeout is too short.
export const COLD_TIMEOUT = 180000;

// Snap what the user would see by scrolling: `name`, then `name-b`, `name-c`, ... one screen apart, through the
// element that actually scrolls at `anchor` (the nearest scrollable ancestor, else the document). Screenshots are
// viewport-only, and the committees workspace scrolls inside its own panel, which full-page shots don't capture.
export async function snapScrolled(page, snap, name, anchor, maxParts = 6) {
  const scroller = await page.locator(anchor).first().evaluateHandle((el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement;
  });
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  await snap(name);
  for (let i = 1; i < maxParts; i++) {
    const moved = await scroller.evaluate((el) => {
      const before = el.scrollTop;
      el.scrollTop = before + el.clientHeight * 0.9;
      return el.scrollTop > before;
    });
    if (!moved) break;
    await page.waitForTimeout(300);
    await snap(`${name}-${String.fromCharCode(97 + i)}`);
  }
  await scroller.evaluate((el) => { el.scrollTop = 0; });
}
