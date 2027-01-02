// Helpers for design-critique capture flows (run by run-frontend's driver.mjs --steps).

// A cold dev server compiles a route on first hit (30 s+); Playwright's default 30 s timeout is too short.
export const COLD_TIMEOUT = 180000;

// Snap what the user would see by scrolling: `name`, then `name-b`, `name-c`, ... through the element that actually
// scrolls at `anchor` (the nearest scrollable ancestor, else the document). Screenshots are viewport-only, and the
// committees workspace scrolls inside its own panel, which full-page shots don't capture.
// Each step is the scroller's height minus what covers its top (the anchor's offset at scrollTop 0: a sticky header
// in the workspace panel, the app bar on a page) and a small overlap, so nothing scrolls past unseen. A last part that
// moved 64 px or less isn't taken: on a page that scrolls by only its 48 px app bar it would repeat the first shot.
// What such a part would have shown is logged, unless it is just that app-bar height (blank page filler).
const OVERLAP = 24;
const MIN_PART = 64;
const APP_BAR = 48;
export async function snapScrolled(page, snap, name, anchor, maxParts = 6) {
  const anchorEl = page.locator(anchor).first();
  const scroller = await anchorEl.evaluateHandle((el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement;
  });
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  const covered = await scroller.evaluate((el, a) => {
    const top = el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
    return Math.max(0, Math.min(a.getBoundingClientRect().top - top, el.clientHeight / 2));
  }, await anchorEl.elementHandle());
  await snap(name);
  let i = 1;
  for (; i < maxParts; i++) {
    const moved = await scroller.evaluate((el, step) => {
      const before = el.scrollTop;
      el.scrollTop = before + el.clientHeight - step;
      return el.scrollTop - before;
    }, covered + OVERLAP);
    if (moved <= MIN_PART) {
      if (moved > APP_BAR) console.log(`snapScrolled  ${name}: last ${moved} px not captured (under ${MIN_PART} px)`);
      break;
    }
    await page.waitForTimeout(300);
    await snap(`${name}-${String.fromCharCode(97 + i)}`);
  }
  if (i === maxParts && (await scroller.evaluate((el) => el.scrollTop + el.clientHeight < el.scrollHeight - 1)))
    console.log(`snapScrolled  ${name}: stopped at ${maxParts} parts with more below`);
  await scroller.evaluate((el) => { el.scrollTop = 0; });
}

// Time from an action to the moment its content is on screen, logged so the manifest can note slow loads
// ("Committees: blank for 2.1 s"). Static shots show only the settled state; this is the one record of how long the
// user waited. Keep fixed pauses (animations) outside `fn`, or every step reads as slow.
export async function timed(label, fn) {
  const t = Date.now();
  await fn();
  console.log(`settle  ${label}  ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
