/**
 * The HTML of one small fixture per PDF report type, compared with a stored snapshot. After an
 * intended change, update it with `pnpm --filter node-pdf-generation exec jest -u htmlSnapshots` and
 * review the diff. The generators run as callShapes.ts calls them, so a change to how processJob
 * calls them isn't caught here.
 */
import { withClockAt } from '@voter-file-tool/shared-validators/testClock';
import { buildPdfCall, type DeployedModules } from '../callShapes';
import { fixturesFor, RENDER_CONTEXT } from '../fixtures';

// utils.ts imports Puppeteer, an ES module Jest can't load. No PDF is printed here.
jest.mock('puppeteer', () => ({ launch: jest.fn() }));
jest.mock('../../../src/s3Utils', () => ({ uploadFileToR2: jest.fn() }));

// DeployedModules is typed loosely; fixtureContracts.test.ts checks the real signatures.
const modules: DeployedModules = {
  utils: jest.requireActual('../../../src/utils'),
  committeeMappingHelpers: jest.requireActual('../../../src/committeeMappingHelpers'),
  committeeRosterConfig: jest.requireActual('../../../src/committeeRosterConfig'),
  signInSheetHelpers: jest.requireActual('../../../src/signInSheetHelpers'),
};

/** One tag per line, without changing the HTML itself, so a snapshot diff stays readable. */
const tagsOf = (html: string): string[] => html.split(/(?<=>)(?=<)/);

beforeAll(() => {
  // The stylesheet link contains the port, which the developer's shell can set.
  process.env.PORT = '8080';
});

it.each(fixturesFor('quick').map((f) => [f.input.jobType, f] as const))('%s HTML', (_jobType, fixture) => {
  const { html } = withClockAt(RENDER_CONTEXT.now, () => buildPdfCall(fixture.input, modules));
  expect([html].flat().map(tagsOf)).toMatchSnapshot();
});
