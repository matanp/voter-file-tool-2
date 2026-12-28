import { searchByName, snapResults } from './record-search-quick-name.mjs';

// Steps for driver.mjs on /recordsearch with SYNTHETIC results, for screenshots that may be published
// (PR descriptions, docs). /api/fetchFilteredData is fulfilled with 100 of "1,234" made-up voters, some of
// them committee members; any other /api call made after the page loads is logged so you can check it does
// not show real data. Shots: recordsearch-results and recordsearch-details (the pane from md up, the sheet
// on phones). Sign in as a Leader or up to see committees.
// NAME env var sets the typed search (default "Alex Sample"); the results are always the fake ones.
// ACT=ReadAccess (Developer session) sets the acting role first, to show the page hiding committees.
const FIRSTS = ['ALEX', 'ALEXA', 'ALEXANDER', 'ALEXANDRA', 'ALEXIS'];
const STREETS = ['EXAMPLE ST', 'SAMPLE AVE', 'PLACEHOLDER RD'];
const ed = (i) => 1 + (i % 9);
const committee = (electionDistrict) => ({
  committeeListId: 100 + electionDistrict, cityTown: 'ROCHESTER', legDistrict: 17, electionDistrict,
});
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const records = Array.from({ length: 100 }, (_, i) => ({
  VRCNUM: `TEST${String(i + 1).padStart(6, '0')}`,
  committeeId: null, addressForCommittee: null, latestRecordEntryYear: 2026, latestRecordEntryNumber: 1,
  lastName: i % 4 === 3 ? 'SAMPLES' : 'SAMPLE', firstName: FIRSTS[Math.floor(i / 5) % 5], middleInitial: 'QRSTU'[i % 5],
  suffixName: i === 6 ? 'JR' : null, houseNum: 100 + i * 10, street: STREETS[i % 3],
  apartment: i % 5 === 2 ? String(i) : null, halfAddress: null, resAddrLine2: null, resAddrLine3: null,
  city: 'EXAMPLETOWN', state: 'NY', zipCode: '00000', zipSuffix: null,
  telephone: `(555)010-01${String(i).padStart(2, '0')}`, email: i % 3 === 0 ? `alex.sample${i}@example.com` : null,
  mailingAddress1: null, mailingAddress2: null, mailingAddress3: null, mailingAddress4: null,
  mailingCity: null, mailingState: null, mailingZip: null, mailingZipSuffix: null,
  party: ['DEM', 'REP', 'BLK', 'WOR'][i % 4], gender: i % 2 ? 'F' : 'M',
  DOB: isoDay(Date.UTC(1950 + (i * 7) % 55, i % 12, 1 + (i % 28))), L_T: '17',
  electionDistrict: ed(i), countyLegDistrict: '22', stateAssmblyDistrict: '136',
  stateSenateDistrict: '56', congressionalDistrict: '25', CC_WD_Village: null, townCode: '080',
  lastUpdate: '2026-01-15', originalRegDate: isoDay(Date.UTC(1990 + (i % 30), 5, 1)),
  statevid: `NY0000000000${String(i).padStart(4, '0')}`, hasDiscrepancy: false,
  homeCommittee: committee(ed(i)),
  // Every 4th voter serves on their own ED's committee; one of them serves elsewhere.
  ...(i % 4 === 0 ? { activeCommittee: committee(i === 8 ? 12 : ed(i)) } : {}),
}));

export default async function (page, { width, snap }) {
  page.on('request', (r) => {
    if (r.url().includes('/api/') && !r.url().includes('/api/fetchFilteredData'))
      console.error(`[synthetic] unmocked API call: ${r.method()} ${r.url()}`);
  });
  await page.route('**/api/fetchFilteredData', (route) =>
    route.fulfill({ json: { data: records, totalRecords: 1234 } }));

  if (process.env.ACT) {
    await page.evaluate((role) => localStorage.setItem('actingPermissions', role), process.env.ACT);
    await page.reload({ waitUntil: 'networkidle' });
  }
  // Keep the Next.js dev indicator out of the shots.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await searchByName(page, process.env.NAME ?? 'Alex Sample');
  await snapResults(page, { width, snap });
}
