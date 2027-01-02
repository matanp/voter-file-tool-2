// Helpers for design-critique capture flows (run by run-frontend's driver.mjs --steps).

// A cold dev server compiles a route on first hit (30 s+); Playwright's default 30 s timeout is too short.
export const COLD_TIMEOUT = 180000;

// Snap what the user would see by scrolling: `name`, then `name-b`, `name-c`, ... Screenshots are viewport-only, and
// the committees workspace and record search scroll inside their own panels, which full-page shots don't capture.
// The scroller is the nearest scrollable ancestor of the (visible) `anchor`. When that is the document but the anchor
// fits on the screen, whatever makes the document scroll isn't the anchor's content (the workspace is a fixed-height
// split pane; 1 px screen-reader text can stretch the page), so a panel inside the anchor holds it: the tallest
// scrollable one is used, and any other panel with content below is logged.
// Each step is the scroller's height minus what sticks or is fixed at its top (the workspace panel's header, a sticky
// app bar) and a small overlap, so nothing scrolls past unseen. The document's last step is skipped only when nothing
// inside the anchor reaches into it: `main` is min-h-screen under the 48 px app bar, so the document often scrolls
// by 48 px of blank filler, which would repeat the first shot.
const OVERLAP = 24;
const APP_BAR = 48;
export async function snapScrolled(page, snap, name, anchor, maxParts = 6) {
  const anchorEl = page.locator(anchor).filter({ visible: true }).first(); // inactive tab panels are hidden copies
  const found = await anchorEl.evaluate((el, appBar) => {
    const scrolls = (n) => {
      const oy = getComputedStyle(n).overflowY;
      return (oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1;
    };
    const label = (n) => n.tagName.toLowerCase() + (n.getAttribute('aria-label') ? `[${n.getAttribute('aria-label')}]` : '');
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (scrolls(n)) { n.dataset.snapScroller = '1'; return { inner: false, others: [] }; }
    }
    const doc = document.scrollingElement;
    doc.scrollTop = 0;
    if (el.getBoundingClientRect().bottom > doc.clientHeight + appBar) return { inner: false, others: [] };
    const panels = [...el.querySelectorAll('*')].filter((n) => scrolls(n) && n.getClientRects().length)
      .sort((a, b) => b.clientHeight - a.clientHeight);
    if (!panels.length) return { inner: false, others: [] };
    panels[0].dataset.snapScroller = '1';
    return { inner: label(panels[0]), others: panels.slice(1).map(label) };
  }, APP_BAR);
  const marked = page.locator('[data-snap-scroller]');
  const scroller = (await marked.count()) ? await marked.first().elementHandle() : await page.evaluateHandle(() => document.scrollingElement);
  if (found.inner) console.log(`snapScrolled  ${name}: scrolling the inner panel ${found.inner}`);
  for (const o of found.others) console.log(`snapScrolled  ${name}: ${o} also scrolls and isn't captured`);

  const isDoc = await scroller.evaluate((el) => el === document.scrollingElement);
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  const covered = await scroller.evaluate((el) => {
    const top = el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
    let bottom = top;
    for (const n of (el === document.scrollingElement ? document.body : el).querySelectorAll('*')) {
      const pos = getComputedStyle(n).position;
      if (pos !== 'sticky' && pos !== 'fixed') continue;
      const r = n.getBoundingClientRect();
      if (r.height && r.top <= top + 2 && r.bottom > bottom) bottom = r.bottom;
    }
    return Math.min(bottom - top, el.clientHeight / 2);
  });
  await snap(name);
  let i = 1;
  for (; i < maxParts; i++) {
    const { moved, content } = await scroller.evaluate((el, [step, a]) => {
      const before = el.scrollTop;
      const seenTo = before + el.clientHeight; // in the scroller's content coordinates
      el.scrollTop = before + el.clientHeight - step;
      const moved = el.scrollTop - before;
      // Does any content inside the anchor end below what the last shot showed? Content is visible text, replaced
      // elements (select, img, svg, ...) and drawn bottom borders, not box extents: a min-h-screen wrapper
      // (PageContainer) ends at the filler's bottom without holding anything there.
      const origin = el === document.scrollingElement ? -el.scrollTop : el.getBoundingClientRect().top - el.scrollTop;
      const shown = (r) => r.height > 1 && r.width > 1; // not 1 px screen-reader text
      let low = 0;
      const text = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let t = text.nextNode(); t; t = text.nextNode()) {
        if (!t.data.trim() || !t.parentElement || !shown(t.parentElement.getBoundingClientRect())) continue;
        range.selectNodeContents(t);
        const r = range.getBoundingClientRect();
        if (r.height) low = Math.max(low, r.bottom - origin);
      }
      for (const n of a.querySelectorAll('*')) {
        const r = n.getBoundingClientRect();
        if (!shown(r)) continue;
        const replaced = /^(SELECT|INPUT|TEXTAREA|IMG|svg|VIDEO|CANVAS|IFRAME)$/.test(n.tagName);
        if (replaced || parseFloat(getComputedStyle(n).borderBottomWidth) > 0) low = Math.max(low, r.bottom - origin);
      }
      return { moved, content: low > seenTo + 1 };
    }, [covered + OVERLAP, await anchorEl.elementHandle()]);
    if (moved <= 0 || (isDoc && moved <= APP_BAR && !content)) break;
    await page.waitForTimeout(300);
    await snap(`${name}-${String.fromCharCode(97 + i)}`);
  }
  if (i === maxParts && (await scroller.evaluate((el) => el.scrollTop + el.clientHeight < el.scrollHeight - 1)))
    console.log(`snapScrolled  ${name}: stopped at ${maxParts} parts with more below`);
  await scroller.evaluate((el) => { el.scrollTop = 0; delete el.dataset?.snapScroller; });
}

// Time from an action to the moment its content is on screen, logged so the manifest can note slow loads
// ("Committees: blank for 2.1 s"). Static shots show only the settled state; this is the one record of how long the
// user waited. Keep fixed pauses (animations) outside `fn`, or every step reads as slow.
export async function timed(label, fn) {
  const t = Date.now();
  await fn();
  console.log(`settle  ${label}  ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
