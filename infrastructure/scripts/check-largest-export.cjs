// Runs the largest voter-list export with made-up data and the node flags from ecosystem.config.js, to compare two
// servers' files and memory. Touches neither the database nor storage. A real export peaks higher, because Prisma's own
// memory for reading the rows (about 115-270 MB in tests) isn't here. Run it on a built server while no reports run:
//   node infrastructure/scripts/check-largest-export.cjs [file.xlsx]    (Linux only: it reads /proc)
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SERVER = path.resolve(__dirname, '../../apps/report-server');
const outputFile = process.argv[2];
const OVER_LIMIT = 3; // Exit code

if (!process.env.EXPORT_CHECK_CHILD) {
  const [app] = require(path.join(SERVER, 'ecosystem.config.js')).apps;
  const { status } = spawnSync(process.execPath, [...app.node_args, __filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, EXPORT_CHECK_CHILD: app.max_memory_restart },
  });
  if (status !== 0 && status !== OVER_LIMIT) console.error('❌ The export failed or ran out of memory');
  process.exit(status ?? 1);
}

const serverRequire = createRequire(path.join(SERVER, 'dist/index.js'));
// s3Utils refuses to load without these. The upload below never uses them.
process.env.R2_ACCOUNT_ID ||= 'unused';
process.env.R2_ACCESS_KEY_ID ||= 'unused';
process.env.R2_SECRET_ACCESS_KEY ||= 'unused';

const hash = createHash('sha256');
let bytes = 0;
serverRequire('./s3Utils').uploadFileToR2 = async (stream) => {
  const file = outputFile ? fs.openSync(outputFile, 'w') : null;
  for await (const chunk of stream) {
    hash.update(chunk);
    bytes += chunk.length;
    if (file !== null) fs.writeSync(file, chunk);
  }
  return true;
};

const { Prisma } = serverRequire('@prisma/client');
const { convertPrismaVoterRecordToAPI, MAX_RECORDS_FOR_EXPORT } = serverRequire('@voter-file-tool/shared-validators');
const { generateUnifiedXLSXAndUpload } = serverRequire('./xlsxGenerator');

const fields = Prisma.dmmf.datamodel.models
  .find((model) => model.name === 'VoterRecord')
  .fields.filter((field) => field.kind !== 'object');

function madeUpValue(field, row) {
  if (field.type === 'Int') return row;
  if (field.type === 'Boolean') return true;
  if (field.type === 'DateTime') return new Date(Date.UTC(1980, 0, 1 + row));
  return `${field.name.slice(0, 9)} ${row} val`;
}

async function main() {
  // Stands in for the ~23 MB the running server holds before a report starts.
  const baseline = Array.from({ length: 23 * 1024 }, (_, i) => Buffer.alloc(1000, 'x').toString('latin1') + i);

  const records = Array.from({ length: MAX_RECORDS_FOR_EXPORT }, (_, row) =>
    Object.fromEntries(fields.map((field) => [field.name, madeUpValue(field, row)]))
  ).map(convertPrismaVoterRecordToAPI);

  const log = console.log;
  console.log = () => {};
  await generateUnifiedXLSXAndUpload(
    records,
    'export-check.xlsx',
    { selectedFields: fields.map((field) => field.name), includeCompoundFields: { name: true, address: true } },
    'voterList'
  );
  console.log = log;

  const peakMb = Number(/VmHWM:\s+(\d+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1]) / 1024;
  const limitMb = parseInt(process.env.EXPORT_CHECK_CHILD, 10);
  console.log(`node ${process.version}: ${records.length} rows, ${(bytes / 1e6).toFixed(1)} MB, sha256 ${hash.digest('hex')}`);
  console.log(`Peak memory ${peakMb.toFixed(0)} MB (with ${baseline.length / 1024} MB held), without the database read. PM2 limit ${limitMb} MB`);
  if (peakMb >= limitMb) {
    console.error('❌ PM2 could restart the server in the middle of this export');
    process.exitCode = OVER_LIMIT;
  }
}

main();
