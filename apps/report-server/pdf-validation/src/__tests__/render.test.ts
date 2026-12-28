import { fork } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { resolveBrowser, type ResolvedBrowser } from '../browsers';
import { SERVER_DIR, readJson, type BrowserName } from '../common';
import type { RunManifest } from '../manifest';
import { MEASURED_FIXTURES } from '../measurements';
import { fixturesFor } from '../fixtures';
import { render, type RenderOptions } from '../render';
import { writeSummary } from '../summary';
import { runLevelChecks, type VerifyResults } from '../verify';
import type { WorkerJob } from '../worker';

/** How long the stand-in worker takes over a render. */
const WORKER_MS = 60;

const mockObjects = new Map<string, Buffer>();
jest.mock('../storage', () => ({
  loadStorageConfig: () => ({ r2: { R2_BUCKET_NAME: 'test' }, source: 'test-bucket' }),
  Storage: class {
    put = async (key: string, body: Buffer | string) => void mockObjects.set(key, Buffer.from(body));
    get = async (key: string) => mockObjects.get(key);
    exists = async (key: string) => mockObjects.has(key);
    delete = async (key: string) => void mockObjects.delete(key);
  },
}));
jest.mock('../common', () => {
  const { mkdtempSync } = jest.requireActual<typeof import('fs')>('fs');
  const { tmpdir } = jest.requireActual<typeof import('os')>('os');
  return { ...jest.requireActual<object>('../common'), SERVER_DIR: mkdtempSync(`${tmpdir()}/pdf-render-test-`) };
});
jest.mock('../diagnostics', () => ({
  ...jest.requireActual<object>('../diagnostics'),
  gitRevision: () => ({
    commit: '0123456789abcdef',
    commitTime: '2026-01-01T00:00:00Z',
    branch: 'main',
    dirty: [' M apps/report-server/pdf-validation/src/worker.ts'],
  }),
}));
jest.mock('../browsers', () => {
  const actual = jest.requireActual<typeof import('../browsers')>('../browsers');
  return { ...actual, resolveBrowser: jest.fn(actual.resolveBrowser) };
});
jest.mock('child_process', () => ({ ...jest.requireActual<object>('child_process'), fork: jest.fn() }));

/** Fetches the stylesheet and uploads a PDF, as the real worker's Chrome would. */
function fakeWorker(_file: string, _args: string[], { env }: { env: NodeJS.ProcessEnv }) {
  const child = new EventEmitter();
  const work = async (job: WorkerJob) => {
    await fetch(`http://127.0.0.1:${env.PORT}/tailwind.css`).then((r) => r.text());
    await new Promise((r) => setTimeout(r, WORKER_MS));
    mockObjects.set(job.key, Buffer.from('%PDF-1.7\n%%EOF\n'));
    child.emit('message', { type: 'done', ok: true, renderMs: WORKER_MS });
    child.emit('exit', 0, null);
  };
  return Object.assign(child, { send: (job: WorkerJob) => void work(job), kill: () => true });
}

const distDir = path.join(SERVER_DIR, 'dist');
const serviceCache = process.env.PUPPETEER_CACHE_DIR;
let runsDir: string;

beforeAll(() => {
  fs.mkdirSync(distDir);
  for (const mod of ['utils', 'committeeMappingHelpers', 'committeeRosterConfig', 'signInSheetHelpers']) fs.writeFileSync(path.join(distDir, `${mod}.js`), '');
  fs.mkdirSync(path.join(SERVER_DIR, 'public'));
  fs.writeFileSync(path.join(SERVER_DIR, 'public', 'tailwind.css'), 'body{}');
  fs.writeFileSync(path.join(SERVER_DIR, '.env'), 'PORT=1\n');
  // Jest can't load the real Puppeteer, which is an ES module.
  const packageFile = (file: string, content: string) => {
    const full = path.join(SERVER_DIR, 'node_modules', file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  for (const name of ['puppeteer', 'puppeteer-core', '@puppeteer/browsers']) packageFile(`${name}/package.json`, JSON.stringify({ name, version: '26.0.0', main: 'index.js' }));
  packageFile('puppeteer-core/lib/puppeteer/revisions.js', "exports.PUPPETEER_REVISIONS = { chrome: '160.1', 'chrome-headless-shell': '160.2' };");
  packageFile('@puppeteer/browsers/index.js', "exports.computeExecutablePath = ({ browser, buildId, cacheDir }) => `${cacheDir}/${browser}/${buildId}`;");
  process.env.PUPPETEER_CACHE_DIR = path.join(SERVER_DIR, 'no-browsers');
});
beforeEach(() => {
  runsDir = fs.mkdtempSync(path.join(SERVER_DIR, 'runs-'));
  mockObjects.clear();
  jest.mocked(fork).mockImplementation(fakeWorker as never);
  jest.spyOn(process.stdout, 'write').mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  if (serviceCache === undefined) delete process.env.PUPPETEER_CACHE_DIR;
  else process.env.PUPPETEER_CACHE_DIR = serviceCache;
  fs.rmSync(SERVER_DIR, { recursive: true, force: true });
});

async function run(overrides: Partial<RenderOptions>) {
  const code = await render({
    mode: 'quick',
    browser: 'both',
    runsDir,
    envFile: '',
    deployedDistDir: distDir,
    caseTimeoutMs: 10_000,
    invocationTimeoutMs: 60_000,
    overridden: [],
    fixtures: null,
    allowInstall: false,
    measured: null,
    failureScenarios: null,
    ...overrides,
  });
  const runDir = path.join(runsDir, fs.readdirSync(runsDir).find((name) => /^\d{8}T/.test(name))!);
  return { code, runDir, manifest: readJson<RunManifest>(path.join(runDir, 'manifest.json')) };
}

const measured = { repetitions: 1, intervalMs: 20, idleMs: 0 };
const ids = (mode: 'quick' | 'full') => fixturesFor(mode).map((f) => f.id);

describe('with no browser installed', () => {
  it.each<[string, Partial<RenderOptions>, string[], string[] | null]>([
    ['the mode', {}, ids('quick'), null],
    ['--fixtures', { fixtures: ['changes-empty'] }, ['changes-empty'], null],
    ['--measured', { mode: 'full', measured }, ids('full').filter((id) => (MEASURED_FIXTURES as readonly string[]).includes(id)), [...MEASURED_FIXTURES]],
    ['--measured --fixtures', { mode: 'full', measured, fixtures: ['changes-empty'] }, ['changes-empty'], ['changes-empty']],
  ])('picks fixtures from %s, then stops before rendering', async (_, options, selected, measuredFixtures) => {
    const { code, manifest } = await run(options);
    expect(code).toBe(1);
    expect(manifest.fixtures.map((f) => f.id)).toEqual(selected);
    expect(manifest.measured?.fixtures ?? null).toEqual(measuredFixtures);
    expect(manifest.failures).toEqual([
      expect.stringContaining('browser chrome: Error: chrome@160.1 is not installed'),
      expect.stringContaining('browser shell: Error: chrome-headless-shell@160.2 is not installed'),
    ]);
    expect(manifest.renders).toEqual([]);
  });
});

describe('with a stand-in browser and worker', () => {
  beforeEach(() => {
    jest.mocked(resolveBrowser).mockImplementation((browser: BrowserName) => ({ browser, product: 'chrome', headless: true, buildId: '1', executablePath: '', cacheDir: '', harnessInstalled: false }) satisfies ResolvedBrowser);
  });

  it.each([
    ['a normal run', null],
    ['a measured run', measured],
  ])('times the worker and finds its stylesheet request in %s', async (_, measure) => {
    const { code, manifest } = await run({ browser: 'chrome', fixtures: ['changes-empty'], measured: measure });
    expect(manifest.failures).toEqual([]);
    expect(code).toBe(0);
    expect(manifest.renders).toHaveLength(1);
    const [record] = manifest.renders;
    expect(record!.durationMs).toBeGreaterThanOrEqual(WORKER_MS - 5);
    expect(record!.cssRequests).toEqual([expect.objectContaining({ path: '/tailwind.css', status: 200 })]);
  });

  it("records the box's commit, which verify's checks and summary show", async () => {
    const { runDir, manifest } = await run({ browser: 'chrome', fixtures: ['changes-empty'] });
    const checks = runLevelChecks(manifest, { state: 'missing' } as never);
    expect(checks).toContainEqual({
      id: 'harness-revision',
      status: 'needs-review',
      detail: expect.stringContaining('(local edits:  M apps/report-server/pdf-validation/src/worker.ts)'),
    });
    const results = {
      runId: manifest.runId,
      status: 'pass',
      counts: { pass: 0, fail: 0, 'needs-review': 0 },
      items: [],
      runChecks: checks,
      verifier: { revision: { unavailable: 'none' }, node: '' },
      image: null,
      tools: null,
      approvalsSha256: null,
      llmReview: 'missing',
    } as unknown as VerifyResults;
    writeSummary(runDir, manifest, results, new Map());
    expect(fs.readFileSync(path.join(runDir, 'summary.md'), 'utf8')).toContain('| Harness (box) | 0123456789ab, src ');
  });
});
