// Jest can't load Puppeteer, which ships only ES modules. Nothing here launches it.
jest.mock('puppeteer', () => ({ launch: jest.fn() }));

import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import { generateHTML } from '../utils';

test('the witness and notary statements leave the signature count blank, and five signature rows are printed', () => {
  const html = generateHTML(
    [{ name: 'ALEX SAMPLE', address: '1 TEST ST', office: 'Sheriff' }],
    [],
    'Democratic',
    calendarDateSchema.parse('2027-06-22'),
    1
  );
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  expect(text.match(/sheet containing [^.]*? signatures/g)).toEqual([
    'sheet containing (fill in number) __________ signatures',
    'sheet containing (fill in number) __________ signatures',
  ]);
  expect(text.match(/\d\. __\/__\//g)).toEqual([
    '1. __/__/',
    '2. __/__/',
    '3. __/__/',
    '4. __/__/',
    '5. __/__/',
  ]);
});
