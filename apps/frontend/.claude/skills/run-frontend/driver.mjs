// Screenshot pages of the running frontend at several widths, signed in via a session token.
//
//   node driver.mjs --token <tok> [--out DIR] [--sizes 375,768,1280] [--full] [--aria] [--axe] [--targets]
//                   [--steps file.mjs] <path>...
//
// For each path and width: load it, measure document scrollWidth/clientWidth (prints "OVERFLOW" when
// the page is wider than the viewport), save <out>/<slug>-<width>.png. With --steps, after loading it
// calls the file's default export: async (page, { width, path, snap }) => {...}; snap(name) saves
// <out>/<name>-<width>.png and logs overflow at that moment. A steps file that takes its own first shot
// exports `firstShot = false`, and the driver skips <slug>-<width>.png. --aria also saves each shot's ARIA
// snapshot (accessible names, roles, headings) as <name>-<width>.aria.yml. --axe also runs axe-core's WCAG A/AA
// rules on each shot and saves the violations as <name>-<width>.axe.json (axe-core from the repo's node_modules,
// or AXE_PATH). --targets saves <name>-<width>.targets.json: each visible control under 24x24 CSS px, with its
// size and whether it passes WCAG 2.5.8's spacing exception.
//
// Every shot also logs "shift N", the cumulative layout shift since the previous shot, when it is over 0.
// Shots hide the Next dev badge. The run fails on a load answered with HTTP 400 or more, and on a shot of the
// app's not-found or error page or with Next's error dialog open; it warns when Next's badge counts issues.
//
// Needs playwright-core installed in $PW_DIR (default $TMPDIR/run-frontend-pw) and a Playwright
// Chromium in the ms-playwright cache (or CHROME_PATH). See SKILL.md.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = { out: join(tmpdir(), 'run-frontend-shots'), sizes: '375,768,1280', base: 'http://localhost:3000', paths: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--full') opt.full = true;
  else if (a === '--aria') opt.aria = true;
  else if (a === '--axe') opt.axe = true;
  else if (a === '--targets') opt.targets = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = args[++i];
  else opt.paths.push(a);
}
if (!opt.token || !opt.paths.length) {
  console.error('usage: node driver.mjs --token <tok> [--out DIR] [--sizes 375,768,1280] [--full] [--aria] [--axe] [--targets] [--steps file.mjs] <path>...');
  process.exit(1);
}

const pwDir = process.env.PW_DIR ?? join(tmpdir(), 'run-frontend-pw');
const pwEntry = join(pwDir, 'node_modules/playwright-core/index.mjs');
if (!existsSync(pwEntry)) {
  console.error(`playwright-core not found in ${pwDir}. Run: mkdir -p ${pwDir} && npm --prefix ${pwDir} i playwright-core@1.59.0`);
  process.exit(1);
}
const { chromium } = await import(pathToFileURL(pwEntry).href);

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    for (const d of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
      for (const rel of [
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-linux64/chrome', 'chrome-linux/chrome',
      ]) if (existsSync(join(cache, d, rel))) return join(cache, d, rel);
    }
  }
  console.error('No Playwright Chromium found. Run: npx playwright@1.59.0 install chromium  (or set CHROME_PATH)');
  process.exit(1);
}

// axe-core ships with the frontend's dev dependencies (pnpm store); AXE_PATH overrides.
function findAxe() {
  if (process.env.AXE_PATH) return process.env.AXE_PATH;
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir !== dirname(dir); dir = dirname(dir)) {
    const direct = join(dir, 'node_modules/axe-core/axe.min.js');
    if (existsSync(direct)) return direct;
    const store = join(dir, 'node_modules/.pnpm');
    if (!existsSync(store)) continue;
    for (const d of readdirSync(store).filter((d) => d.startsWith('axe-core@')).sort().reverse()) {
      const f = join(store, d, 'node_modules/axe-core/axe.min.js');
      if (existsSync(f)) return f;
    }
  }
  console.error('axe-core not found: run pnpm install in this checkout, or set AXE_PATH to axe.min.js');
  process.exit(1);
}
const axeSource = opt.axe ? readFileSync(findAxe(), 'utf8') : null;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const runAxe = async (page) => {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(`${axeSource}\n;0`); // CDP evaluate, so a page CSP can't block it
  return page.evaluate(async (tags) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return r.violations.map((v) => ({
      id: v.id, impact: v.impact, help: v.help, tags: v.tags.filter((t) => t.startsWith('wcag')),
      nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })),
    }));
  }, AXE_TAGS);
};

// Controls under 24x24 and WCAG 2.5.8's spacing test: a 24px circle centred on each undersized target must not
// intersect another target, or another undersized target's circle.
const measureTargets = (page) => page.evaluate(() => {
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=option]';
  const els = [...document.querySelectorAll(sel)].map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ el, r }) => {
      if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight)) return false;
      // Not a target: hidden, inert or click-through controls, such as the aria-hidden input a Radix checkbox adds
      // inside a form.
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none' && Number(cs.opacity) > 0 &&
        !el.closest('[aria-hidden="true"], [inert]');
    });
  const small = (r) => r.width < 24 || r.height < 24;
  const centre = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  const circleHitsBox = ([cx, cy], b) => Math.hypot(cx - Math.max(b.left, Math.min(cx, b.right)), cy - Math.max(b.top, Math.min(cy, b.bottom))) < 12;
  return els.filter(({ r }) => small(r)).map(({ el, r }) => {
    const c = centre(r);
    const clash = els.find((o) => o.el !== el && !o.el.contains(el) && !el.contains(o.el) &&
      (circleHitsBox(c, o.r) || (small(o.r) && Math.hypot(c[0] - centre(o.r)[0], c[1] - centre(o.r)[1]) < 24)));
    const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return { name, tag: el.tagName.toLowerCase(), width: Math.round(r.width), height: Math.round(r.height),
      x: Math.round(r.left), y: Math.round(r.top), spacingPasses: !clash,
      ...(clash ? { clashesWith: (clash.el.getAttribute('aria-label') || clash.el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) } : {}) };
  });
});

// Runs before any page script on every load: hide the Next dev badge (its host element; the overlay's error
// dialog stays in the DOM, so the check below still finds it) and record layout shifts.
const initPage = () => {
  const style = () => {
    const s = document.createElement('style');
    s.textContent = 'nextjs-portal{display:none!important}';
    document.documentElement.appendChild(s);
  };
  if (document.documentElement) style(); else document.addEventListener('DOMContentLoaded', style);
  window.__shift = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
};
// The full-page panels' own sentences (ErrorPanel, app/not-found.tsx, Next's default 404). Not their titles: drawers
// show "Something went wrong" as an in-page alert, which is a state worth shooting.
const ERROR_PAGE = /This page hit an unexpected error|This page doesn.t exist or has moved|This page could not be found/;
const checkPage = async (page, label) => {
  if (await page.getByText(ERROR_PAGE).filter({ visible: true }).count())
    throw new Error(`${label}: the app's not-found or error page is showing`);
  if (await page.locator('[data-nextjs-dialog]').count())
    throw new Error(`${label}: Next's error dialog is open (see the server log)`);
  const issues = await page.locator('[data-issues]').first().textContent({ timeout: 500 }).catch(() => null);
  if (issues?.trim()) console.log(`${label}  WARNING: Next's badge shows "${issues.trim().replace(/\s+/g, ' ')}"`);
};

const stepsModule = opt.steps ? await import(pathToFileURL(resolve(opt.steps)).href) : null;
const steps = stepsModule?.default ?? null;
mkdirSync(opt.out, { recursive: true });
const browser = await chromium.launch({ executablePath: findChrome() });
const overflow = (p) => p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
const report = (label, [sw, cw]) => console.log(`${label}  ${sw}/${cw}${sw > cw ? '  OVERFLOW' : ''}`);

try {
  for (const path of opt.paths) {
    const slug = path.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home';
    for (const width of opt.sizes.split(',').map(Number)) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : width < 1024 ? 1024 : 800 } });
      await ctx.addInitScript(initPage);
      await ctx.addCookies([{ name: 'authjs.session-token', value: opt.token, domain: new URL(opt.base).hostname, path: '/' }]);
      const page = await ctx.newPage();
      // First hit of a route compiles it in next dev; can take 30s+.
      const res = await page.goto(opt.base + path, { waitUntil: 'networkidle', timeout: 180000 });
      if (res && res.status() >= 400) throw new Error(`${path} at ${width}: HTTP ${res.status()}`);
      await page.waitForTimeout(1000);
      const snap = async (name) => {
        const f = join(opt.out, `${name}-${width}.png`);
        await checkPage(page, f);
        await page.screenshot({ path: f, fullPage: !!opt.full });
        if (opt.aria) writeFileSync(join(opt.out, `${name}-${width}.aria.yml`), await page.locator('body').ariaSnapshot());
        if (opt.axe) writeFileSync(join(opt.out, `${name}-${width}.axe.json`), JSON.stringify(await runAxe(page), null, 1));
        if (opt.targets) writeFileSync(join(opt.out, `${name}-${width}.targets.json`), JSON.stringify(await measureTargets(page), null, 1));
        const shift = await page.evaluate(() => { const s = window.__shift ?? 0; window.__shift = 0; return s; });
        report(f + (shift > 0.001 ? `  shift ${shift.toFixed(3)}` : ''), await overflow(page));
      };
      if (!steps || stepsModule.firstShot !== false) await snap(slug);
      if (steps) await steps(page, { width, path, snap });
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
