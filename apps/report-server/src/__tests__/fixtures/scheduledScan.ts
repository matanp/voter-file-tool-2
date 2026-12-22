// Preloaded into the server by errorReportingServer.test.ts. Runs the first scheduled scan after
// 50 ms, not the one-minute minimum, and fakes the scan itself, which needs a database.
import Module from 'node:module';

const { setTimeout: realSetTimeout } = globalThis;
globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) =>
  realSetTimeout(fn, ms === 60_000 ? 50 : ms, ...args)) as typeof setTimeout;

const loader = Module as unknown as {
  _load: (request: string, ...rest: unknown[]) => unknown;
};
const realLoad = loader._load;
loader._load = function (request, ...rest) {
  const loaded = realLoad.call(this, request, ...rest);
  if (request !== '@voter-file-tool/shared-prisma') return loaded;
  return {
    ...(loaded as object),
    runBoeEligibilityFlagging: async () => {
      if (process.env.FAKE_SCAN === 'fails') throw new Error('scan failed');
    },
  };
};
