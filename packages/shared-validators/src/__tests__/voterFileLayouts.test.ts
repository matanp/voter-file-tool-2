import { layoutsForCounty } from '../voterFileLayouts';

it.each([
  ['28', ['monroe']],
  ['34', ['onondaga']],
  ['99', []],
])('offers county %s only its own layouts', (countyCode, layouts) => {
  expect(layoutsForCounty(countyCode)).toEqual(layouts);
});
