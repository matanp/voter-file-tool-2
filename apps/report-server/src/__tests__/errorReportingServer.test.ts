/**
 * Runs the real server as a child process against a fake Sentry, frontend and R2, and breaks it
 * each way ticket 52 lists. Nothing here needs a database (its address refuses connections) or
 * Chrome.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS } from '../reportTypes/absenteeStandardBallotRequest';
import { listen, startSentryListener, waitFor } from './helpers/sentryListener';

jest.setTimeout(60_000);

const APP_DIR = path.join(__dirname, '../..');
const REPORT_ID = 'cmabcdefghijklmnopqrstuvw';

const voterList = {
  type: 'voterList',
  format: 'xlsx',
  name: 'Voterly list',
  reportAuthor: 'Jane Voterly',
  jobId: REPORT_ID,
  searchQuery: [{ field: 'lastName', values: ['Voterly'] }],
};
const absentee = {
  type: 'absenteeReport',
  format: 'xlsx',
  name: 'Voterly absentee',
  reportAuthor: 'Jane Voterly',
  jobId: REPORT_ID,
  csvFileKey: 'csv-uploads/Voterly.csv',
};
const scan = {
  type: 'boeEligibilityFlagging',
  format: 'txt',
  name: 'Voterly scan',
  reportAuthor: 'Jane Voterly',
  jobId: REPORT_ID,
};

// An empty folder, so the child can't load a real .env.
const emptyDir = mkdtempSync(path.join(tmpdir(), 'report-server-'));
afterAll(() => rmSync(emptyDir, { recursive: true, force: true }));

function run(
  script: string,
  args: string[],
  env: Record<string, string>,
  preload: string[] = []
) {
  const child = spawn(
    process.execPath,
    [
      ...[require.resolve('ts-node/register/transpile-only'), ...preload].flatMap(
        (file) => ['-r', file]
      ),
      path.join(APP_DIR, script),
      ...args,
    ],
    {
      cwd: emptyDir,
      env: {
        PATH: process.env.PATH,
        TS_NODE_PROJECT: path.join(APP_DIR, 'tsconfig.json'),
        POSTGRES_PRISMA_URL: 'postgresql://u:p@127.0.0.1:1/none',
        BOE_FLAGGING_RESCAN_ENABLED: 'false',
        ...env,
      },
    }
  );
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  return { child, output: () => output };
}

const exitCode = (child: ChildProcess) =>
  new Promise<number | null>((resolve) => child.once('exit', resolve));

async function freePort() {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('the server', () => {
  let sentry: Awaited<ReturnType<typeof startSentryListener>>;
  let frontend: Awaited<ReturnType<typeof listen>>;
  let r2: Awaited<ReturnType<typeof listen>>;
  const children: ChildProcess[] = [];
  let callbacks: { success: boolean }[] = [];
  let callbackStatus = 200;

  const start = async (env: Record<string, string> = {}, preload?: string[]) => {
    const port = await freePort();
    const { child, output } = run('src/index.ts', [], {
      PORT: String(port),
      CALLBACK_URL: `http://127.0.0.1:${frontend.port}/api/reportComplete`,
      SENTRY_DSN: sentry.dsn,
      R2_ENDPOINT: `http://127.0.0.1:${r2.port}`,
      R2_ACCESS_KEY_ID: 'x',
      R2_SECRET_ACCESS_KEY: 'x',
      R2_BUCKET_NAME: 'bucket',
      ...env,
    }, preload);
    children.push(child);
    await waitFor(() => output().includes('Server is running'), `the server\n${output()}`);
    const post = (body: string | Buffer) =>
      fetch(`http://127.0.0.1:${port}/start-job`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: new Uint8Array(Buffer.from(body)),
      });
    return { output, post, postJob: (job: unknown) => post(gzipSync(JSON.stringify(job))) };
  };

  /** Every event sent once the server has had time to send one too many. */
  const settledEvents = async () => {
    await waitFor(() => sentry.events.length > 0, 'a Sentry event');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sentry.bodies.join('\n')).not.toMatch(/voterly/i);
    expect(sentry.otherItems).toEqual([]);
    return sentry.events.map((event) => event.tags);
  };

  beforeAll(async () => {
    sentry = await startSentryListener();
    frontend = await listen((body) => {
      callbacks.push(JSON.parse(body));
      return { status: callbackStatus, body: 'refused for Jane Voterly' };
    });
    const row = ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS.map(() => '1').join(',');
    const csv = `${ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS.join(',')}\n${row}\n`;
    r2 = await listen((_, req) =>
      req.method === 'GET'
        ? { status: 200, body: csv }
        : { status: 200, body: '', headers: { ETag: '"x"' } }
    );
  });
  beforeEach(() => {
    sentry.events.length = 0;
    sentry.bodies.length = 0;
    sentry.checkIns.length = 0;
    callbacks = [];
    callbackStatus = 200;
  });
  afterAll(async () => {
    for (const child of children) child.kill();
    await Promise.all([sentry.close(), frontend.close(), r2.close()]);
  });

  describe('with a DSN', () => {
    let server: Awaited<ReturnType<typeof start>>;
    beforeAll(async () => {
      server = await start();
    });

    it('reports a job that throws', async () => {
      expect((await server.postJob(voterList)).status).toBe(200);
      expect(await settledEvents()).toEqual([
        expect.objectContaining({ failure: 'job', job_type: 'voterList', report_id: REPORT_ID }),
      ]);
      expect(callbacks).toEqual([expect.objectContaining({ success: false })]);
    });

    it('reports a failed scan, which sends no callback', async () => {
      await server.postJob(scan);
      expect(await settledEvents()).toEqual([
        expect.objectContaining({ failure: 'job', job_type: 'boeEligibilityFlagging' }),
      ]);
      expect(callbacks).toEqual([]);
      // Only scheduled scans check in.
      expect(sentry.checkIns).toEqual([]);
    });

    it('reports a refused callback', async () => {
      callbackStatus = 401;
      await server.postJob(absentee);
      expect(await settledEvents()).toEqual([
        { failure: 'callback', job_type: 'absenteeReport', report_id: REPORT_ID },
      ]);
      expect(sentry.events[0]?.exception?.values?.[0]?.value).toBe(
        'Report callback refused with HTTP 401'
      );
      expect(callbacks).toEqual([expect.objectContaining({ success: true })]);
    });

    it.each([
      ['fails validation', () => gzipSync(JSON.stringify({ ...voterList, format: 'Voterly' }))],
      ['is not JSON', () => gzipSync('Jane Voterly')],
      ['is not gzip', () => Buffer.from('Jane Voterly')],
      ['is over the size limit', () => Buffer.alloc(2 * 1024 * 1024 + 1, 'Voterly ')],
    ])('reports a body that %s', async (_, body) => {
      expect((await server.post(body())).ok).toBe(false);
      expect(await settledEvents()).toEqual([
        expect.objectContaining({ failure: 'start_job' }),
      ]);
    });
  });

  it('reports a callback that cannot be sent once, though it tries twice', async () => {
    const { output, postJob } = await start({
      CALLBACK_URL: `http://127.0.0.1:${await freePort()}/api/reportComplete`,
    });
    await postJob(absentee);
    await waitFor(() => output().includes('Queue worker error'), 'the second callback to fail');
    expect(await settledEvents()).toEqual([
      expect.objectContaining({ failure: 'callback', job_type: 'absenteeReport' }),
    ]);
  });

  it('reports an invalid CALLBACK_URL, then exits', async () => {
    const { child } = run('src/index.ts', [], {
      CALLBACK_URL: 'not a url',
      SENTRY_DSN: sentry.dsn,
    });
    expect(await exitCode(child)).toBe(1);
    expect(await settledEvents()).toEqual([{ failure: 'uncaught' }]);
  });

  it.each([
    ['works', 'ok', []],
    ['fails', 'error', [{ failure: 'job', job_type: 'boeEligibilityFlagging' }]],
  ])('checks in a scheduled scan that %s', async (outcome, status, tags) => {
    await start(
      {
        BOE_FLAGGING_RESCAN_ENABLED: 'true',
        BOE_FLAGGING_RESCAN_INITIAL_DELAY_MINUTES: '1',
        FAKE_SCAN: outcome,
      },
      [path.join(__dirname, 'fixtures/scheduledScan.ts')]
    );
    await waitFor(() => sentry.checkIns.length > 1, 'both check-ins');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sentry.checkIns.map((c) => c.status)).toEqual(['in_progress', status]);
    expect(sentry.checkIns[1]?.check_in_id).toBe(sentry.checkIns[0]?.check_in_id);
    expect(sentry.events.map((event) => event.tags)).toEqual(tags);
  });

  it('sends nothing without a DSN', async () => {
    const { postJob } = await start({ SENTRY_DSN: '' });
    await postJob(voterList);
    expect((await postJob({ ...voterList, format: 'x' })).status).toBe(400);
    await waitFor(() => callbacks.length === 1, 'the callback');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sentry.bodies).toEqual([]);
  });

  it('reports an uncaught exception or rejection, then exits, with or without a DSN', async () => {
    const crash = async (kind: string, withDsn: boolean, preload?: string[]) => {
      const listener = await startSentryListener();
      const { child } = run('src/__tests__/fixtures/crash.ts', [kind], {
        SENTRY_DSN: withDsn ? listener.dsn : '',
      }, preload);
      const code = await exitCode(child);
      await listener.close();
      expect(listener.bodies.join('\n')).not.toMatch(/voterly/i);
      return {
        code,
        events: listener.events.map(({ level, tags, exception }) => ({
          level,
          tags,
          handled: exception?.values?.[0]?.mechanism?.handled,
        })),
      };
    };
    const reported = {
      code: 1,
      events: [{ level: 'fatal', tags: { failure: 'uncaught' }, handled: false }],
    };
    const silent = { code: 1, events: [] };
    expect(
      await Promise.all([
        crash('exception', true),
        crash('rejection', true),
        crash('rejection', true, [path.join(__dirname, 'fixtures/pm2Listener.ts')]),
        crash('exception', false),
        crash('rejection', false),
      ])
    ).toEqual([reported, reported, reported, silent, silent]);
  });
});
