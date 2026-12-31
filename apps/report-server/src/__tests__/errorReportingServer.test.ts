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
import { reportTimingsSchema } from '@voter-file-tool/shared-validators';
import { ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS } from '../reportTypes/absenteeStandardBallotRequest';
import { MAX_JOB_JSON_BYTES } from '../jobBody';
import { createWebhookSignature } from '../webhookUtils';
import { listen, startSentryListener, waitFor } from './helpers/sentryListener';

jest.setTimeout(60_000);

const APP_DIR = path.join(__dirname, '../..');
const REPORT_ID = 'cmabcdefghijklmnopqrstuvw';
const START_JOB_SECRET = 'start-job-secret';

const sign = (body: Buffer, timestamp = Math.floor(Date.now() / 1000)) => ({
  'x-webhook-timestamp': String(timestamp),
  'x-webhook-signature': createWebhookSignature(
    Buffer.concat([Buffer.from(`${timestamp}.`), body]),
    START_JOB_SECRET
  ),
});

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
  let callbacks: { success: boolean; type?: string; timings?: unknown }[] = [];
  let callbackTraces: unknown[] = [];
  let callbackStatus = 200;
  let r2DelayMs = 0;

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
      START_JOB_SECRET,
      ...env,
    }, preload);
    children.push(child);
    await waitFor(() => output().includes('Server is running'), `the server\n${output()}`);
    const post = (
      body: Buffer,
      headers: Record<string, string> = sign(body),
      path = '/start-job'
    ) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: new Uint8Array(body),
        // Some Node versions throw on a 401 without this.
        credentials: 'omit',
      });
    const getVersion = () => fetch(`http://127.0.0.1:${port}/version`);
    return {
      output,
      post,
      getVersion,
      postJob: (job: unknown, headers: Record<string, string> = {}) => {
        const body = gzipSync(JSON.stringify(job));
        return post(body, { ...sign(body), ...headers });
      },
    };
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
    frontend = await listen((body, req) => {
      callbacks.push(JSON.parse(body));
      callbackTraces.push(req.headers['sentry-trace']);
      return { status: callbackStatus, body: 'refused for Jane Voterly' };
    });
    const row = ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS.map(() => '1').join(',');
    const csv = `${ABSENTEE_STANDARD_BALLOT_REQUEST_HEADERS.join(',')}\n${row}\n`;
    r2 = await listen(async (_, req) => {
      if (req.method !== 'GET') return { status: 200, body: '', headers: { ETag: '"x"' } };
      await new Promise((resolve) => setTimeout(resolve, r2DelayMs));
      return { status: 200, body: csv };
    });
  });
  beforeEach(() => {
    sentry.events.length = 0;
    sentry.bodies.length = 0;
    sentry.checkIns.length = 0;
    callbacks = [];
    callbackTraces = [];
    callbackStatus = 200;
    r2DelayMs = 0;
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

    it('tells anyone its commit and start time, and nothing else', async () => {
      const response = await server.getVersion();
      expect(response.status).toBe(200);
      const body = (await response.json()) as { startedAt: string };
      // Null because ts-node runs the source, which has no build to read a commit from.
      expect(body).toEqual({ commit: null, startedAt: expect.any(String) });
      expect(new Date(body.startedAt).toISOString()).toBe(body.startedAt);
      expect(await (await server.getVersion()).json()).toEqual(body);
    });

    it('reports a job that throws', async () => {
      expect((await server.postJob(voterList)).status).toBe(200);
      expect(await settledEvents()).toEqual([
        expect.objectContaining({ failure: 'job', job_type: 'voterList', report_id: REPORT_ID }),
      ]);
      expect(callbacks).toEqual([expect.objectContaining({ success: false })]);
    });

    it("sends a finished job's timings, with nothing from the job in them", async () => {
      const trace = `${'a'.repeat(32)}-${'b'.repeat(16)}-1`;
      await server.postJob(absentee, { 'sentry-trace': trace });
      await waitFor(() => callbacks.length === 1, 'the callback');
      const time = expect.any(Number);
      // Exactly these fields.
      expect(callbacks[0]?.timings).toEqual({
        queueMs: time,
        totalMs: time,
        stages: {
          readFile: { ms: time, count: 1 },
          build: { ms: time, count: 3 },
          upload: { ms: time, count: 1 },
        },
      });
      expect(callbackTraces).toEqual([trace]);
    });

    it('sends the trace of a job that failed', async () => {
      const trace = `${'c'.repeat(32)}-${'d'.repeat(16)}-1`;
      await server.postJob(voterList, { 'sentry-trace': trace });
      await waitFor(() => callbacks.length === 1, 'the callback');
      expect(callbacks[0]).toMatchObject({ success: false });
      expect(callbackTraces).toEqual([trace]);
      await settledEvents();
    });

    it('times how long a third job waits behind two', async () => {
      r2DelayMs = 1000;
      for (let i = 0; i < 3; i++) await server.postJob(absentee);
      await waitFor(() => callbacks.length === 3, 'the callbacks');
      const queued = callbacks.map(({ timings }) => reportTimingsSchema.parse(timings).queueMs);
      expect(Math.max(...queued.slice(0, 2))).toBeLessThan(500);
      expect(queued[2]).toBeGreaterThanOrEqual(500);
    });

    it('sends the timings of a job that failed, and no trace header that is not one', async () => {
      await server.postJob(voterList, { 'sentry-trace': 'Jane Voterly' });
      await waitFor(() => callbacks.length === 1, 'the callback');
      expect(callbacks[0]).toMatchObject({ success: false });
      expect(callbacks[0]?.timings).toEqual({
        queueMs: expect.any(Number),
        totalMs: expect.any(Number),
        stages: {},
      });
      expect(callbackTraces).toEqual([undefined]);
      await settledEvents();
    });

    it('refuses a scan, which only the server itself may queue', async () => {
      expect((await server.postJob(scan)).status).toBe(400);
      expect(await settledEvents()).toEqual([
        expect.objectContaining({ failure: 'start_job' }),
      ]);
      expect(sentry.checkIns).toEqual([]);
    });

    // Not gzip, so an attempt to unzip it would answer 500.
    const notGzip = Buffer.from('Jane Voterly');
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - 360;
    it.each([
      ['no signature', {}],
      ['a wrong signature', { ...sign(notGzip), 'x-webhook-signature': `sha256=${'0'.repeat(64)}` }],
      ['a stale timestamp', sign(notGzip, sixMinutesAgo)],
    ])('refuses a request with %s before unzipping it', async (_, headers) => {
      expect((await server.post(notGzip, headers)).status).toBe(401);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sentry.bodies).toEqual([]);
    });

    it.each(['/start-job/', '/START-JOB'])('refuses an unsigned request to %s', async (path) => {
      expect((await server.post(notGzip, {}, path)).status).toBe(401);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sentry.bodies).toEqual([]);
    });

    it.each([
      ['has a Content-Encoding', gzipSync(JSON.stringify(voterList)), { 'Content-Encoding': 'gzip' }, 415],
      ['is over the size limit', Buffer.alloc(2 * 1024 * 1024 + 1, 'Voterly '), {}, 413],
    ])('only logs a body that %s, signed or not', async (_, body, headers, status) => {
      expect((await server.post(body, { ...headers })).status).toBe(status);
      expect((await server.post(body, { ...sign(body), ...headers })).status).toBe(status);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(sentry.bodies).toEqual([]);
    });

    it('accepts a job of the largest size and refuses one byte more', async () => {
      const jobOfSize = (bytes: number) => {
        const job = { ...voterList, description: '' };
        job.description = 'x'.repeat(bytes - JSON.stringify(job).length);
        return job;
      };
      expect((await server.postJob(jobOfSize(MAX_JOB_JSON_BYTES))).status).toBe(200);
      await waitFor(() => callbacks.length === 1, 'the callback');
      await settledEvents();
      sentry.events.length = 0;
      expect((await server.postJob(jobOfSize(MAX_JOB_JSON_BYTES + 1))).status).toBe(413);
      expect(await settledEvents()).toEqual([
        { failure: 'start_job', error_code: 'ERR_BUFFER_TOO_LARGE' },
      ]);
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

  it('times the same stages for every report type', async () => {
    const { postJob } = await start({}, [path.join(__dirname, 'fixtures/fakeData.ts')]);
    const scoped = { scope: 'countywide' };
    const dates = { dateFrom: '2026-01-01', dateTo: '2026-02-01' };
    const petition = {
      candidates: [{ name: 'Jane Voterly', office: 'Office', address: '1 Main St' }],
      vacancyAppointments: [{ name: 'Jane Voterly', address: '1 Main St' }],
      party: 'Party',
      electionDate: '2026-06-23',
      numPages: 1,
    };
    const chrome = { chromeLaunch: 1, setContent: 1, print: 1, chromeClose: 1 };
    const pdf = { database: 1, build: 1, ...chrome, upload: 1 };
    const xlsx = { database: 1, build: 1, upload: 1 };
    // Committee reports also regroup their rows, which counts as building.
    const cases: [object, Record<string, number>][] = [
      [{ type: 'ldCommittees', format: 'pdf' }, { ...pdf, build: 2 }],
      [{ type: 'ldCommittees', format: 'xlsx', includeFields: [] }, { ...xlsx, build: 2 }],
      [{ type: 'committeeRoster', format: 'pdf', ...scoped }, { ...pdf, build: 2 }],
      [{ type: 'committeeRoster', format: 'xlsx', ...scoped }, { ...xlsx, build: 2 }],
      [{ type: 'voterList', format: 'xlsx', searchQuery: voterList.searchQuery, includeFields: [] }, xlsx],
      [{ type: 'signInSheet', format: 'pdf', ...scoped }, { ...pdf, database: 2 }],
      [{ type: 'designationWeightSummary', format: 'pdf', ...scoped }, pdf],
      [{ type: 'designationWeightSummary', format: 'xlsx', ...scoped }, xlsx],
      [{ type: 'vacancyReport', format: 'pdf', ...scoped }, pdf],
      [{ type: 'vacancyReport', format: 'xlsx', ...scoped }, xlsx],
      [{ type: 'changesReport', format: 'pdf', ...scoped, ...dates }, pdf],
      [{ type: 'changesReport', format: 'xlsx', ...scoped, ...dates }, xlsx],
      [{ type: 'petitionOutcomesReport', format: 'pdf', ...scoped }, pdf],
      [{ type: 'petitionOutcomesReport', format: 'xlsx', ...scoped }, xlsx],
      [{ type: 'designatedPetition', format: 'pdf', payload: petition }, { build: 1, ...chrome, upload: 1 }],
    ];
    for (const [job, counts] of cases) {
      callbacks = [];
      const response = await postJob({
        name: 'Jane Voterly',
        reportAuthor: 'Jane Voterly',
        jobId: REPORT_ID,
        ...job,
      });
      expect([job, response.status]).toEqual([job, 200]);
      await waitFor(() => callbacks.length === 1, 'the callback');
      const [callback] = callbacks;
      const timings = reportTimingsSchema.parse(callback?.timings);
      const ran = Object.entries(timings.stages).map(([stage, { count }]) => [stage, count]);
      expect([job, callback?.success, Object.fromEntries(ran)]).toEqual([job, true, counts]);
      expect(JSON.stringify(callback?.timings)).not.toMatch(/voterly/i);
    }
  });

  it("sends only a voter import's queue wait and total", async () => {
    const { postJob } = await start({}, [path.join(__dirname, 'fixtures/fakeData.ts')]);
    const response = await postJob({
      type: 'voterImport',
      format: 'txt',
      name: 'Voterly import',
      reportAuthor: 'Jane Voterly',
      jobId: REPORT_ID,
      fileKey: 'voter-file-uploads/Voterly.txt',
      fileName: 'Voterly.txt',
      year: new Date().getFullYear(),
      recordEntryNumber: 1,
    });
    expect(response.status).toBe(200);
    await waitFor(() => callbacks.length === 1, 'the callback');
    expect(callbacks[0]).toMatchObject({ success: true });
    expect(callbacks[0]?.timings).toEqual({
      queueMs: expect.any(Number),
      totalMs: expect.any(Number),
      stages: {},
    });
  });

  // finish-jobs.sh relies on this order to know when a restart loses nothing.
  it('logs that the queue is empty at the start and once every queued job is done', async () => {
    const { output, postJob } = await start();
    const queueLines = () =>
      output().match(/^(Queued \w+ job|Job queue is empty|Server is running on)/gm);
    await waitFor(() => queueLines()?.length === 2, 'the first empty queue');
    const jobs = [voterList, absentee, voterList, absentee];
    await Promise.all(jobs.map((job) => postJob(job)));
    await waitFor(() => callbacks.length === jobs.length, 'the callbacks');
    await waitFor(() => queueLines()?.at(-1) === 'Job queue is empty', 'the queue to empty');
    expect(queueLines()?.slice(0, 2)).toEqual(['Server is running on', 'Job queue is empty']);
    expect(queueLines()?.filter((line) => line.startsWith('Queued'))).toHaveLength(jobs.length);
    const lastEmpty = output().lastIndexOf('Job queue is empty');
    expect(output().lastIndexOf('\ndone')).toBeLessThan(lastEmpty);
  });

  it('refuses signed jobs when it has no secret', async () => {
    const { output, postJob } = await start({ START_JOB_SECRET: '' });
    expect(output()).toContain('START_JOB_SECRET is not set');
    expect((await postJob(voterList)).status).toBe(401);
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
    expect(callbacks).toEqual([]);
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
