// Design-critique capture flow for US-08 (Leader, first login), for run-frontend's driver.mjs. Start path: /
// Follows the expert path: home -> Committees -> ED 1 detail -> Pending -> Seats & Weight, then opens an ED with no
// filled seats (in vft_ust, ED 2: no LTED weight either), where personas met "not set" next to "0.00".
// Desktop opens ED 1's detail by itself; on a phone the list comes first, so the flow taps ED 1 (step 03 is
// phone-only) and goes back to the list for step 06.
import { COLD_TIMEOUT, snapScrolled, timed } from './lib.mjs';

export const firstShot = false; // 01-home is the flow's own first shot

export default async function (page, { width, snap }) {
  page.setDefaultTimeout(COLD_TIMEOUT);
  const phone = width < 768;
  const tabs = page.getByRole('tablist', { name: 'Committee sections' });
  // Row text runs together, e.g. "Rochester ED 11/4 seats filled2 pending".
  const edRow = page.locator('button', { hasText: 'seats filled' }).first();
  const emptyEdRow = page.locator('button', { hasText: '0/4 seats filled' }).first();
  // Detail data loads client-side after the tab bar renders, and tab underlines animate.
  const settle = async () => {
    await page.waitForLoadState('networkidle');
    await page.getByText('Loading committee details').waitFor({ state: 'hidden' });
    await page.waitForTimeout(1000);
  };
  const openTab = async (name) => {
    const tab = tabs.getByRole('tab', { name });
    await tab.click();
    await page.waitForFunction((el) => el.getAttribute('aria-selected') === 'true', await tab.elementHandle());
    await settle();
  };

  await snapScrolled(page, snap, '01-home', 'main');

  // Desktop: the app bar link. Phone: the bar link is hidden, so this is the home page's button.
  await timed('02 committees', async () => {
    await page.getByRole('link', { name: /^Committees$/ }).filter({ visible: true }).first().click();
    await page.waitForURL(/\/committees/);
    await edRow.waitFor();
    if (!phone) await tabs.waitFor();
    await settle();
  });
  await snapScrolled(page, snap, '02-committees', phone ? 'main' : '[role=tablist]');

  if (phone) {
    await timed('03 detail', async () => {
      await edRow.click();
      await tabs.waitFor();
      await settle();
    });
    await snapScrolled(page, snap, '03-committee-detail', '[role=tablist]');
  }

  await openTab(/Pending/);
  await snapScrolled(page, snap, '04-pending', '[role=tabpanel]');

  await openTab(/Seats/);
  await snapScrolled(page, snap, '05-seats-weight', '[role=tabpanel]');

  if (phone) {
    await page.getByRole('button', { name: 'Back to committees' }).click();
    await emptyEdRow.waitFor();
  }
  await timed('06 empty ED', async () => {
    await emptyEdRow.click();
    await tabs.waitFor();
    await settle();
  });
  await openTab(/Roster/);
  await snapScrolled(page, snap, '06-empty-ed-roster', '[role=tabpanel]');

  await openTab(/Seats/);
  await snapScrolled(page, snap, '07-empty-ed-seats-weight', '[role=tabpanel]');
}
