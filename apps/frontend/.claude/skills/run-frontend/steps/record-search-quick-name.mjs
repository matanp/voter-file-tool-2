// Steps for driver.mjs on /recordsearch: search with the name box, then open the first result's details
// (beside the list from md up, in a sheet on phones).
// NAME env var overrides the search (default "John Smith").
export async function searchByName(page, name) {
  const [first, ...rest] = name.split(' ');
  await page.getByLabel('First name', { exact: true }).fill(first);
  await page.getByLabel('Last name', { exact: true }).fill(rest.join(' '));
  await page.getByRole('button', { name: /^search\b/i }).first().click();
  await rows(page).first().waitFor({ timeout: 90000 });
}

const rows = (page) => page.getByRole('list', { name: 'Voter records' }).getByRole('button');

export async function snapResults(page, { width, snap }) {
  await snap('recordsearch-results');
  await rows(page).first().click();
  if (width < 768) await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(800);
  await snap('recordsearch-details');
}

export default async function (page, ctx) {
  await searchByName(page, process.env.NAME ?? 'John Smith');
  await snapResults(page, ctx);
}
