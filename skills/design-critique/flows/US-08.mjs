// Design-critique capture flow for US-08 (Leader, first login), for run-frontend's driver.mjs. Start path: /
// Follows the expert path: home -> Committees -> ED 1 detail -> Pending -> Seats & Weight.
// Desktop opens ED 1's detail by itself; on a phone the list comes first, so the flow taps ED 1 (step 03 is
// phone-only). Ignore the driver's own home-<width> shot; 01-home is the flow's.
import { COLD_TIMEOUT, snapScrolled } from './lib.mjs';

export default async function (page, { width, snap }) {
  page.setDefaultTimeout(COLD_TIMEOUT);
  const phone = width < 768;
  const tabs = page.getByRole('tablist', { name: 'Committee sections' });
  // Row text runs together, e.g. "Rochester ED 11/4 seats filled2 pending".
  const edRow = page.locator('button', { hasText: 'seats filled' }).first();
  const settle = () => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(500));

  await snapScrolled(page, snap, '01-home', 'main');

  // Desktop: the app bar link. Phone: the bar link is hidden, so this is the home page's button.
  await page.getByRole('link', { name: /^Committees$/ }).filter({ visible: true }).first().click();
  await page.waitForURL(/\/committees/);
  await edRow.waitFor();
  if (!phone) await tabs.waitFor();
  await settle();
  await snapScrolled(page, snap, '02-committees', phone ? 'main' : '[role=tablist]');

  if (phone) {
    await edRow.click();
    await tabs.waitFor();
    await settle();
    await snapScrolled(page, snap, '03-committee-detail', '[role=tablist]');
  }

  await tabs.getByRole('tab', { name: /Pending/ }).click();
  await settle();
  await snapScrolled(page, snap, '04-pending', '[role=tabpanel]');

  await tabs.getByRole('tab', { name: /Seats/ }).click();
  await settle();
  await snapScrolled(page, snap, '05-seats-weight', '[role=tabpanel]');
}
