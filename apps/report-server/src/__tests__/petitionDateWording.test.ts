// Jest can't load Puppeteer, which ships only ES modules. Nothing here launches it.
jest.mock('puppeteer', () => ({ launch: jest.fn() }));

import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import { generateHTML } from '../utils';

const sheetText = (electionDate: string, numPages = 1) =>
  generateHTML(
    [{ name: 'ALEX SAMPLE', address: '1 TEST ST', office: 'Sheriff' }],
    [],
    'Democratic',
    calendarDateSchema.parse(electionDate),
    numPages,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

test.each([
  ['2026-06-01', 'June 1st, 2026'],
  ['2026-06-02', 'June 2nd, 2026'],
  ['2026-06-03', 'June 3rd, 2026'],
  ['2026-06-04', 'June 4th, 2026'],
  ['2026-08-11', 'August 11th, 2026'],
  ['2026-08-12', 'August 12th, 2026'],
  ['2026-08-13', 'August 13th, 2026'],
  ['2027-09-21', 'September 21st, 2027'],
  ['2027-06-22', 'June 22nd, 2027'],
  ['2026-06-23', 'June 23rd, 2026'],
  ['2028-02-29', 'February 29th, 2028'],
  ['2026-12-31', 'December 31st, 2026'],
])('a petition for %s names the primary as "%s"', (day, wording) => {
  expect(sheetText(day)).toContain(
    `the next primary election of such party, to be held on ${wording}; that my place of residence`,
  );
});

test.each([
  ['2026-01-01', '2026'],
  ['2027-06-22', '2027'],
  ['2028-12-31', '2028'],
])('every signature line of a petition for %s ends in %s', (day, year) => {
  const lines = [1, 2, 3, 4, 5].map((n) => `${n}. __/__/${year}`);
  expect(sheetText(day, 2).match(/\d\. __\/__\/\S*/g)).toEqual([
    ...lines,
    ...lines,
  ]);
});
