// Design-critique capture flow for US-08 (Leader, first login), for run-frontend's driver.mjs. Start path: /
// Follows the expert path (user-story-testing/prep/US-08/expert.md): home -> ED 1 from My committees (its detail,
// Roster) -> Pending -> Seats & Weight, then the committee list and an ED with no filled seats (in vft_ust, ED 2: no
// LTED weight either), where personas met "not set" next to "0.00". Desktop shows the list beside the detail from
// step 02; on a phone "Back to committees" opens it (step 05 is phone-only).
import { COLD_TIMEOUT, snapScrolled, timed } from './lib.mjs';

export const firstShot = false; // 01-home is the flow's own first shot

export default async function (page, { width, snap }) {
  page.setDefaultTimeout(COLD_TIMEOUT);
  const phone = width < 768;
  const tabs = page.getByRole('tablist', { name: 'Committee sections' });
  // Rows are named like "Rochester ED 1 1/4 seats filled 2 waiting on an Admin" on home and in the list. Match the
  // accessible name: the text content runs together ("ED 20/4").
  const edRow = (ed, filled) => {
    const name = new RegExp(`^Rochester ED ${ed} ${filled}/4 seats filled`);
    return page.getByRole('link', { name }).or(page.getByRole('button', { name })).filter({ visible: true }).first();
  };
  // Detail data loads client-side after the tab bar renders. `loaded` is what the user waits for, so it goes inside
  // timed(); `animate` lets tab underlines and row highlights finish and stays outside it.
  const loaded = () => page.getByText('Loading committee details').waitFor({ state: 'hidden' });
  const animate = () => page.waitForTimeout(1000);
  const openTab = async (name) => {
    const tab = tabs.getByRole('tab', { name });
    await tab.click();
    await page.waitForFunction((el) => el.getAttribute('aria-selected') === 'true', await tab.elementHandle());
    await loaded();
    await animate();
  };

  await snapScrolled(page, snap, '01-home', 'main');

  await timed('02 ED 1 from home', async () => {
    await page.getByRole('link', { name: /^Rochester ED 1 / }).first().click();
    await page.waitForURL(/\/committees/);
    await tabs.waitFor();
    await loaded();
  });
  await animate();
  await snapScrolled(page, snap, '02-committee-detail', '[role=tabpanel]');

  await openTab(/Pending/);
  await snapScrolled(page, snap, '03-pending', '[role=tabpanel]');

  await openTab(/Seats/);
  await snapScrolled(page, snap, '04-seats-weight', '[role=tabpanel]');

  if (phone) {
    await timed('05 list', async () => {
      await page.getByRole('button', { name: 'Back to committees' }).click();
      await edRow(2, 0).waitFor();
    });
    await animate();
    await snapScrolled(page, snap, '05-committees', 'main');
  }
  await timed('06 empty ED', async () => {
    await edRow(2, 0).click();
    await tabs.waitFor();
    await loaded();
  });
  await animate();
  await openTab(/Roster/);
  await snapScrolled(page, snap, '06-empty-ed-roster', '[role=tabpanel]');

  await openTab(/Seats/);
  await snapScrolled(page, snap, '07-empty-ed-seats-weight', '[role=tabpanel]');
}
