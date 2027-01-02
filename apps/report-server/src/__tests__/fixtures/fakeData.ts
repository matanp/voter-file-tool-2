// Preloaded into the server by errorReportingServer.test.ts. Every fetch finds nothing, except
// one committee member, because a workbook needs a sheet. Chrome prints a fake PDF. A voter import
// reads its file but saves nothing. So each report type can run without a database or a browser.
import Module from 'node:module';
import { Readable } from 'node:stream';

const loader = Module as unknown as {
  _load: (request: string, ...rest: unknown[]) => unknown;
};
const page = {
  setDefaultTimeout: () => undefined,
  setContent: async () => undefined,
  evaluate: async () => [],
  createPDFStream: async () => Readable.from([Buffer.from('%PDF')]),
};
const browser = { newPage: async () => page, close: async () => undefined };

const committee = {
  cityTown: 'GREECE',
  legDistrict: 1,
  electionDistrict: 1,
  memberships: [{ voterRecord: { firstName: 'Jane', lastName: 'Voterly' } }],
};
const found: Record<string, unknown> = {
  fetchCommitteeData: [committee],
  fetchCommitteeRosterData: [committee],
  fetchLatestVoterImportCompletedAt: null,
};

const packages: Record<string, object> = {
  '@voter-file-tool/shared-prisma': {
    getMostRecentImportVersion: async () => null,
    runBoeEligibilityFlagging: async () => undefined,
  },
  '@voter-file-tool/voter-import-processor': {
    parseVoterFileFromStream: async (stream: Readable) => {
      await stream.toArray();
      return { recordsProcessed: 1, recordsCreated: 1, recordsUpdated: 0, dropdownsUpdated: false };
    },
  },
};

const realLoad = loader._load;
loader._load = function (request, ...rest) {
  if (request === 'puppeteer') return { launch: async () => browser };
  const loaded = realLoad.call(this, request, ...rest) as Record<string, unknown>;
  if (request in packages) return { ...loaded, ...packages[request] };
  if (!/\/(committeeMappingHelpers|fetchVoterRecords)$/.test(request)) return loaded;
  const fakes = Object.keys(loaded)
    .filter((name) => name.startsWith('fetch'))
    .map((name) => [name, async () => (name in found ? found[name] : [])]);
  return { ...loaded, ...Object.fromEntries(fakes) };
};
