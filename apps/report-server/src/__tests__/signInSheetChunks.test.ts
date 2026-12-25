jest.mock('puppeteer', () => ({ launch: jest.fn() }));

import {
  SIGN_IN_SHEET_PAGES_PER_PDF,
  generateSignInSheetHTMLChunks,
} from '../utils';
import type { SignInSheetCommitteeInput } from '../signInSheetHelpers';

const PAGE = '<div data-sign-in-page="true"';

/** The markup of each printed page, in order. */
function pages(html: string): string[] {
  const body = html.slice(html.indexOf('<body>'), html.indexOf('</body>'));
  // The last page is followed by the closing tag of the report's wrapper <div>.
  return body.trimEnd().replace(/<\/div>$/, '').split(PAGE).slice(1);
}

const committee = (cityTown: string, memberCount: number): SignInSheetCommitteeInput => ({
  cityTown,
  legDistrict: 1,
  electionDistrict: 1,
  memberships: Array.from({ length: memberCount }, (_, i) => ({
    submissionMetadata: null,
    voterRecord: {
      VRCNUM: `${cityTown}${i}`,
      lastName: cityTown,
      firstName: `MEMBER${String(i + 1).padStart(4, '0')}`,
      middleInitial: null,
      suffixName: null,
      email: null,
      telephone: null,
    },
  })),
});

const options = { meetingName: 'Reorganization', contactInfoDate: '9/23/2026' };
const chunks = (committees: SignInSheetCommitteeInput[], pagesPerPdf?: number) =>
  generateSignInSheetHTMLChunks(committees, options, pagesPerPdf);

const footers = (html: string): string[] =>
  pages(html).map((page) => {
    const label = />([^<]*) Democratic Committee/.exec(page)?.[1];
    const members = /(\d+) eligible members/.exec(page)?.[1];
    const number = /Page (\d+)/.exec(page)?.[1];
    return `${label} ${members} p${number}`;
  });

describe('generateSignInSheetHTMLChunks', () => {
  // 3 + 1 + 2 pages.
  const sixPages = [committee('BRIGHTON', 17), committee('CHILI', 0), committee('GREECE', 8)];

  it.each([1, 2, 4, 5])('slices of %i hold exactly the whole report’s pages, in order', (pagesPerPdf) => {
    const [whole, ...rest] = chunks(sixPages, Infinity);
    const slices = chunks(sixPages, pagesPerPdf);

    expect(rest).toEqual([]);
    expect(pages(whole)).toHaveLength(6);
    expect(slices).toHaveLength(Math.ceil(6 / pagesPerPdf));
    for (const slice of slices.slice(0, -1)) expect(pages(slice)).toHaveLength(pagesPerPdf);
    expect(slices.flatMap(pages)).toEqual(pages(whole));
  });

  it('keeps a sheet’s page numbers, member count and single title when a slice splits it', () => {
    const slices = chunks(sixPages, 2);

    expect(slices.map(footers)).toEqual([
      ['Brighton 17 p1', 'Brighton 17 p2'],
      ['Brighton 17 p3', 'Chili 0 p1'],
      ['Greece 8 p1', 'Greece 8 p2'],
    ]);
    expect(slices.map((slice) => slice.split('data-sign-in-title').length - 1)).toEqual([1, 1, 1]);
  });

  it('gives each slice its own complete document with the stylesheet', () => {
    for (const slice of chunks(sixPages, 2)) {
      expect(slice).toMatch(/^<!DOCTYPE html>/);
      expect(slice).toContain('<title>Sign-In Sheet</title>');
      expect(slice).toContain('/tailwind.css" rel="stylesheet">');
      expect(slice.trimEnd()).toMatch(/<\/html>$/);
    }
  });

  it('splits only past the production slice size', () => {
    const towns = Array.from({ length: SIGN_IN_SHEET_PAGES_PER_PDF + 1 }, (_, i) => committee(`TOWN${i}`, 1));

    expect(chunks(towns.slice(1))).toHaveLength(1);
    expect(chunks(towns).map((slice) => pages(slice).length)).toEqual([SIGN_IN_SHEET_PAGES_PER_PDF, 1]);
  });

  it('still returns one document when there are no committees', () => {
    const slices = chunks([]);

    expect(slices).toHaveLength(1);
    expect(pages(slices[0])).toEqual([]);
  });
});
