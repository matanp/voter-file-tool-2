// Loaded into the report server with `node -r` by driver.cjs. It times the compiled code at its module
// boundaries and replaces file storage with local files. Nothing in apps/report-server changes.
//
// Each job runs in its own async context, so spans stay with the right job when two overlap.
// A span name is its call path, e.g. `generatePDFAndUpload > page.pdf`. Time a job spends outside any
// span shows up as `unspanned`.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { AsyncLocalStorage } = require('node:async_hooks');
const { Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const FILES = process.env.PERF_FILES_DIR;
const ctx = new AsyncLocalStorage();
const now = () => performance.timeOrigin + performance.now();
const send = (message) => process.send?.(message);

function timed(name, fn) {
  return function (...args) {
    const parent = ctx.getStore();
    if (!parent) return fn.apply(this, args);
    const span = parent.path ? `${parent.path} > ${name}` : name;
    const start = now();
    const loop = performance.eventLoopUtilization();
    // busyMs: how long the event loop ran JavaScript during the span, whichever job it ran for.
    const end = () =>
      send({
        type: 'span', jobId: parent.jobId, span, start, end: now(),
        busyMs: performance.eventLoopUtilization(loop).active, heapMbAtEnd: process.memoryUsage().heapUsed / 2 ** 20,
      });
    return ctx.run({ jobId: parent.jobId, path: span }, () => {
      let result;
      try {
        result = fn.apply(this, args);
      } catch (error) {
        end();
        throw error;
      }
      if (typeof result?.then !== 'function') {
        end();
        return result;
      }
      return result.finally(end);
    });
  };
}

const wrap = (object, names) => {
  for (const name of names) {
    if (typeof object[name] !== 'function') throw new Error(`perf preload: ${name} is gone; update preload.cjs`);
    object[name] = timed(name, object[name]);
  }
};
const named = (exports, pattern) => Object.keys(exports).filter((k) => pattern.test(k) && typeof exports[k] === 'function');

function patchQueue(asyncModule) {
  const target = asyncModule.default ?? asyncModule;
  const original = target.queue;
  target.queue = (worker, concurrency) => {
    const queue = original(
      // index.ts passes an async function, which the async library awaits. Keep this one async too.
      async (job) => {
        send({ type: 'job-start', jobId: job.jobId, jobType: job.type, at: now() });
        try {
          return await ctx.run({ jobId: job.jobId, path: '' }, () => worker(job));
        } finally {
          send({ type: 'job-end', jobId: job.jobId, at: now() });
        }
      },
      concurrency,
    );
    const push = queue.push.bind(queue);
    queue.push = (job, ...rest) => {
      send({ type: 'job-queued', jobId: job.jobId, jobType: job.type, at: now() });
      return push(job, ...rest);
    };
    // For jobs /start-job won't take, such as eligibility flagging, which the server only queues for itself.
    process.on('message', (m) => { if (m?.type === 'push-job') queue.push(m.job); });
    return queue;
  };
}

function patchPuppeteer({ default: puppeteer }) {
  const launch = puppeteer.launch.bind(puppeteer);
  puppeteer.launch = timed('chrome launch', async (options) => {
    const browser = await launch(options);
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async () => {
      const page = await newPage();
      for (const name of ['setContent', 'pdf', 'createPDFStream']) page[name] = timed(`page.${name}`, page[name].bind(page));
      return page;
    };
    browser.close = timed('chrome close', browser.close.bind(browser));
    return browser;
  });
}

function patchStorage(s3) {
  const file = (key) => path.join(FILES, path.basename(key));
  // Output is counted and dropped: reports hold voter data. PDF bytes are still pulled through the stream.
  s3.uploadFileToR2 = async (stream, key) => {
    let bytes = 0;
    await pipeline(stream, new Writable({ write: (chunk, _encoding, done) => { bytes += chunk.length; done(); } }));
    send({ type: 'output', jobId: ctx.getStore()?.jobId, bytes });
    return true;
  };
  s3.downloadFileFromR2 = (key) => fs.promises.readFile(file(key));
  s3.streamFileFromR2 = async (key) => fs.createReadStream(file(key));
  wrap(s3, ['uploadFileToR2', 'downloadFileFromR2', 'streamFileFromR2']);
}

/** One span per Prisma call. A call with `include` runs several SQL statements, one after another. */
function patchPrisma(module) {
  module.prisma = module.prisma.$extends({
    query: { $allOperations: ({ model, operation, args, query }) => timed(`db ${model ? `${model}.` : ''}${operation}`, () => query(args))() },
  });
}

// [path ending or endings, patch]. Every entry must match a module the server loads; driver.cjs fails the run otherwise.
const PATCHES = [
  ['/async/dist/async.js', patchQueue],
  // Puppeteer 26 is ESM only; up to 23 it shipped a CommonJS build.
  [['/puppeteer/lib/puppeteer/puppeteer.js', '/puppeteer/lib/cjs/puppeteer/puppeteer.js'], patchPuppeteer],
  ['/report-server/dist/lib/prisma.js', patchPrisma],
  ['/report-server/dist/s3Utils.js', patchStorage],
  ['/report-server/dist/committeeMappingHelpers.js', (m) => wrap(m, named(m, /^(fetch|map)/))],
  ['/report-server/dist/utils.js', (m) => wrap(m, named(m, /^generate/))],
  ['/report-server/dist/pdfMerge.js', (m) => wrap(m, ['mergeTaggedPdfs'])],
  ['/report-server/dist/xlsxGenerator.js', (m) => wrap(m, named(m, /^generate/))],
  ['/report-server/dist/utils/xlsxUtils.js', (m) => wrap(m, ['createWorksheet', 'createWorksheetWithFieldWidths', 'generateXLSXBuffer'])],
  ['/report-server/dist/utils/csvProcessor.js', (m) => wrap(m.CsvProcessor.prototype, ['loadData'])],
  ['/report-server/dist/webhookUtils.js', (m) => wrap(m, ['postReportCallback'])],
  ['/voter-import-processor/dist/voterRecordProcessor.js', (m) => wrap(m, ['bulkSaveVoterRecords'])],
  ['/voter-import-processor/dist/dropdownListProcessor.js', (m) => wrap(m, ['bulkSaveDropdownLists'])],
  ['/shared-prisma/dist/boeEligibilityFlagging.js', (m) => wrap(m, ['runBoeEligibilityFlagging'])],
];
const endings = (patch) => [patch[0]].flat();
const pending = new Set(PATCHES.map((patch) => endings(patch).join(' or ')));

const loadJs = Module._extensions['.js'];
Module._extensions['.js'] = function (module, filename) {
  loadJs(module, filename);
  const patch = PATCHES.find((p) => endings(p).some((ending) => filename.endsWith(ending)));
  if (!patch) return;
  patch[1](module.exports);
  pending.delete(endings(patch).join(' or '));
};

// processJob catches its own errors, and eligibility jobs send no callback, so this log line is the only signal.
const consoleError = console.error;
console.error = (...args) => {
  const job = ctx.getStore();
  if (job && String(args[0]).startsWith('Error processing job')) {
    send({ type: 'job-error', jobId: job.jobId, error: String(args[1]?.message ?? args[1]).slice(0, 200) });
  }
  consoleError(...args);
};

// The server logs this once it listens; by then every module has loaded.
const consoleLog = console.log;
console.log = (...args) => {
  consoleLog(...args);
  if (String(args[0]).startsWith('Server is running')) send({ type: 'ready', unpatched: [...pending] });
};
