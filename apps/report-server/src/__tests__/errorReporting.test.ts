import { enrichedReportDataSchema } from '@voter-file-tool/shared-validators';
import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { Prisma, PrismaClient } from '@prisma/client';
import { parse } from 'csv-parse/sync';
import {
  captureFailure,
  initErrorReporting,
  invalidStartJobBody,
  scrubEvent,
  scrubMessage,
  startScanCheckIn,
} from '../errorReporting';
import { startSentryListener } from './helpers/sentryListener';

const REPORT_ID = 'cmabcdefghijklmnopqrstuvw';
const job = {
  type: 'voterList',
  jobId: REPORT_ID,
  name: 'Voterly list',
  reportAuthor: 'Jane Voterly',
  searchQuery: [{ field: 'lastName', values: ['Voterly'] }],
};

const thrownBy = (fn: () => unknown): Error => {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected a throw');
};

describe('scrubMessage', () => {
  it.each([
    [
      '\nInvalid `prisma.voterRecord.findMany()` invocation:\n\n{\n  where: {\n    lastName: "Voterly"\n  }\n}\n\nUnknown argument',
      'Invalid prisma.voterRecord.findMany() invocation',
    ],
    [
      'Failed to fetch voter records: \nInvalid `prisma_1.prisma.voterRecord.count()` invocation in\n/opt/x.js:1:2',
      'Invalid prisma_1.prisma.voterRecord.count() invocation',
    ],
    ['Raw query failed. Message: `invalid input: "Voterly"`', 'Raw query failed. Message:'],
    [`Unexpected token 'V', "Voterly, J"... is not valid JSON`, 'Unexpected token'],
    ['value is "O"Voterly" Jane', 'value is'],
    ['no such voter\nJane Voterly', 'no such voter'],
    ['bounced: jane@voterly.example now', 'bounced: [email] now'],
    ['GET https://r2.example/Voterly.pdf?sig=abc failed', 'GET [url] failed'],
    ['voter 12345678 born 01/02/1950', 'voter [number] born [number]'],
    ["Can't reach database server", "Can't reach database server"],
    ['Report callback refused with HTTP 401', 'Report callback refused with HTTP 401'],
    ['"Voterly"', '(message withheld)'],
    ['', '(message withheld)'],
  ])('%j becomes %j', (message, expected) => {
    expect(scrubMessage(message)).toBe(expected);
  });
});

describe('scrubEvent', () => {
  it('drops every field that is not on its list', () => {
    const event: ErrorEvent = {
      type: undefined,
      event_id: 'e1',
      message: 'Voterly',
      server_name: 'Voterly',
      transaction: 'Voterly',
      logentry: { message: 'Voterly' },
      request: { data: 'Voterly', cookies: { a: 'Voterly' } },
      user: { email: 'jane@voterly.example' },
      extra: { body: 'Voterly' },
      contexts: { job: { name: 'Voterly' } },
      breadcrumbs: [{ message: 'Voterly' }],
      fingerprint: ['Voterly'],
      tags: { job_type: 'Jane Voterly', report_id: 'Voterly', other: 'Voterly', failure: 'job' },
      exception: {
        values: [
          {
            type: 'Jane Voterly',
            value: 'bad row "Voterly"',
            mechanism: { type: 'generic', handled: true, data: { a: 'Voterly' } },
            stacktrace: {
              frames: [
                { filename: '/a.js', lineno: 1, vars: { a: 'Voterly' }, context_line: 'Voterly' },
              ],
            },
          },
        ],
      },
    };
    const scrubbed = scrubEvent(event);
    expect(JSON.stringify(scrubbed)).not.toMatch(/voterly/i);
    expect(scrubbed).toMatchObject({
      event_id: 'e1',
      tags: { failure: 'job' },
      exception: { values: [{ type: 'Error', value: 'bad row' }] },
    });
  });
});

describe('invalidStartJobBody', () => {
  it('names the fields and codes, and keeps a known type and the job id', () => {
    const { error, job: ref } = invalidStartJobBody(job, [
      { path: ['searchQuery', 0, 'field'], code: 'invalid_value' },
    ]);
    expect(error.message).toBe(
      'Invalid /start-job body: searchQuery.0.field (invalid_value)'
    );
    expect(ref).toEqual({ type: 'voterList', jobId: REPORT_ID });
  });

  it('leaves out column header keys, which come from the request', () => {
    const { error } = invalidStartJobBody(job, [
      { path: ['xlsxConfig', 'columnHeaders', 'Jane Voterly'], code: 'invalid_type' },
    ]);
    expect(error.message).toBe(
      'Invalid /start-job body: xlsxConfig.columnHeaders (invalid_type)'
    );
  });

  it.each([null, 'Voterly', { type: 'Voterly' }])('drops the type of %j', (body) => {
    const issues = enrichedReportDataSchema.safeParse(body).error?.issues ?? [];
    expect(issues).toHaveLength(1);
    const { error, job: ref } = invalidStartJobBody(body, issues);
    expect(ref.type).toBeUndefined();
    expect(error.message).not.toContain('Voterly');
  });
});

describe('with a DSN', () => {
  let listener: Awaited<ReturnType<typeof startSentryListener>>;

  beforeEach(async () => {
    listener = await startSentryListener();
    expect(initErrorReporting(listener.dsn)).toBe(true);
  });
  afterEach(async () => {
    await Sentry.close(1000);
    await listener.close();
  });

  const sent = async () => {
    await Sentry.flush(2000);
    expect(listener.bodies.join('\n')).not.toMatch(/voterly/i);
    expect(listener.otherItems).toEqual([]);
    return listener.events;
  };

  it('sends one event with the job type, report id and error code', async () => {
    captureFailure(
      new Prisma.PrismaClientKnownRequestError(
        '\nInvalid `prisma.voterRecord.findMany()` invocation:\n\n  lastName: "Voterly"',
        { code: 'P2002', clientVersion: 'x', meta: { target: 'Voterly' } }
      ),
      { failure: 'job', job }
    );
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      level: 'error',
      tags: {
        failure: 'job',
        job_type: 'voterList',
        report_id: REPORT_ID,
        error_code: 'P2002',
      },
      exception: {
        values: [
          {
            type: 'PrismaClientKnownRequestError',
            value: 'Invalid prisma.voterRecord.findMany() invocation',
          },
        ],
      },
    });
    expect(events[0]?.exception?.values?.[0]?.stacktrace?.frames?.length).toBeGreaterThan(0);
  });

  it('says when the database cannot be reached', async () => {
    const prisma = new PrismaClient({
      datasourceUrl: 'postgresql://u:p@127.0.0.1:1/none',
      errorFormat: 'minimal', // What NODE_ENV=production selects.
    });
    const error = await prisma.voterRecord
      .findMany({ where: { lastName: 'Voterly' } })
      .catch((e: unknown) => e);
    captureFailure(error, { failure: 'job', job });
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0]?.exception?.values?.[0]?.value).toMatch(
      /findMany\(\) invocation: can't reach the database server$/
    );
  });

  it.each([
    ['JSON', () => JSON.parse('Voterly, Jane')],
    ['CSV', () => parse('a,b\nJane "Voterly",1\n')],
  ])('hides the text a %s parser failed on, in the message and the stack', async (_, fn) => {
    captureFailure(thrownBy(fn), { failure: 'job', job });
    expect(await sent()).toHaveLength(1);
  });

  it('does not turn message lines into stack frames', async () => {
    captureFailure(
      new Error('bad row\n    at line 1, value is Jane Voterly (Voterly:1:2)\nat Voterly'),
      { failure: 'job', job }
    );
    expect(await sent()).toHaveLength(1);
  });

  it('keeps the frames of async callers', async () => {
    const error = new Error('x');
    error.stack = 'Error: x\n    at f (/app/a.js:1:2)\n    at async /app/b.js:3:4\n    at async g (/app/c.js:5:6)';
    captureFailure(error, { failure: 'job', job });
    const frames = (await sent())[0]?.exception?.values?.[0]?.stacktrace?.frames;
    expect(frames?.map((f) => f.filename)).toEqual(['/app/c.js', '/app/b.js', '/app/a.js']);
  });

  it('sends the cause in the same event', async () => {
    const cause = Object.assign(new Error('connect "Voterly"'), { code: 'ECONNREFUSED' });
    captureFailure(new Error('fetch failed', { cause }), { failure: 'callback', job });
    const events = await sent();
    expect(events).toHaveLength(1);
    expect(events[0]?.tags?.error_code).toBe('ECONNREFUSED');
    expect(events[0]?.exception?.values?.map((e) => e.value)).toEqual([
      'connect',
      'fetch failed',
    ]);
  });

  it('withholds a thrown value that is not an Error', async () => {
    captureFailure('Jane Voterly', { failure: 'uncaught' });
    expect((await sent())[0]?.exception?.values?.[0]?.value).toBe(
      'A non-Error value was thrown'
    );
  });

  it('tags a follow-up scan with the import it came from, not its own job id', async () => {
    captureFailure(new Error('x'), {
      failure: 'job',
      job: { type: 'boeEligibilityFlagging', jobId: 'cmzzzzzzzzzzzzzzzzzzzzzzz', sourceReportId: REPORT_ID },
    });
    expect((await sent())[0]?.tags).toEqual({
      failure: 'job',
      job_type: 'boeEligibilityFlagging',
      source_report_id: REPORT_ID,
    });
  });

  it.each(['ok', 'error'] as const)('checks a scan in and out (%s)', async (status) => {
    startScanCheckIn(24)(status);
    expect(await sent()).toEqual([]);
    expect(listener.checkIns.map((c) => c.status)).toEqual(['in_progress', status]);
    expect(listener.checkIns[1]?.check_in_id).toBe(listener.checkIns[0]?.check_in_id);
    expect(listener.checkIns[0]).toMatchObject({
      monitor_slug: 'boe-eligibility-scan',
      monitor_config: { schedule: { type: 'interval', value: 24, unit: 'hour' } },
    });
  });
});

it.each([undefined, ''])('stays off without a DSN (%j)', (dsn) => {
  expect(initErrorReporting(dsn)).toBe(false);
});
