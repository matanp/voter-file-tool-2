// src/index.ts
import './instrument'; // Loads .env and starts Sentry, so it stays the first import.
import express, { NextFunction, Request, Response } from 'express';
import async from 'async';

import path from 'path';
import {
  generateHTML,
  generatePDFAndUpload,
  generateCommitteeReportHTMLChunks,
  generateSignInSheetHTMLChunks,
  generateDesignationWeightSummaryHTML,
  generateVacancyReportHTML,
  generateChangesReportHTML,
  generatePetitionOutcomesReportHTML,
  reportServerPort,
} from './utils';
import {
  generateUnifiedXLSXAndUpload,
  generateDesignationWeightSummaryXLSXAndUpload,
  generateVacancyReportXLSXAndUpload,
  generateChangesReportXLSXAndUpload,
  generatePetitionOutcomesReportXLSXAndUpload,
} from './xlsxGenerator';
import { buildCommitteeRosterReportConfig } from './committeeRosterConfig';
import { processAbsenteeReport } from './reportProcessors';
import { processPetitionJob } from './petitionJob';
import { jobFailedPayload } from './jobRefusedError';
import { processVoterImport } from './reportProcessors/voterImportProcessor';
import {
  createWebhookSignature,
  isStartJobSigned,
  postReportCallback,
  validSentryTrace,
} from './webhookUtils';
import { MAX_JOB_JSON_BYTES, gunzipJob, isTooLarge } from './jobBody';
import { version } from './version';
import {
  formatContactInfoDate,
  resolveSignInSheetTitleScope,
} from './signInSheetHelpers';
import {
  enrichedReportDataSchema,
  z,
  type EnrichedReportData,
  type ReportCompleteWebhookPayload,
  type VoterRecordField,
  convertPrismaVoterRecordToAPI,
  generateReportFilename,
} from '@voter-file-tool/shared-validators';
import { runBoeEligibilityFlagging } from '@voter-file-tool/shared-prisma';
import {
  mapCommitteesToReportShape,
  fetchCommitteeData,
  fetchCommitteeRosterData,
  fetchSignInSheetData,
  fetchLatestVoterImportCompletedAt,
  fetchDesignationWeights,
  fetchVacancyData,
  fetchChangesData,
  fetchPetitionOutcomesData,
} from './committeeMappingHelpers';
import { prisma } from './lib/prisma';
import { fetchVoterRecords } from './lib/fetchVoterRecords';
import {
  processVoterImportJob,
  resolveRecurringBoeFlaggingSchedule,
  startRecurringBoeFlaggingSchedule,
  type WorkerJob,
} from './jobOrchestration';
import { currentJobTimings, timeStage, withJobTimings } from './jobTimings';
import {
  captureFailure,
  invalidStartJobBody,
  startScanCheckIn,
} from './errorReporting';

const QUEUE_CONCURRENCY = 2;

/** `performance.now()` when each job was queued. */
const queuedTimes = new WeakMap<WorkerJob, number>();

/** The `sentry-trace` header each job arrived with, sent back on its callback. */
const requestTraces = new WeakMap<WorkerJob, string>();

const q = async.queue(async (requestData: WorkerJob) => {
  try {
    const queuedAt = queuedTimes.get(requestData) ?? performance.now();
    await withJobTimings(queuedAt, () => processJob(requestData));
  } catch (error) {
    console.error('Queue worker error:', error);
  }
}, QUEUE_CONCURRENCY);

// infrastructure/scripts/finish-jobs.sh reads these two messages, and "Server is running on", to tell whether a
// restart would lose a job, so every job has to be queued through here.
const QUEUE_EMPTY_MESSAGE = 'Job queue is empty';
const enqueueJob = (job: WorkerJob) => {
  queuedTimes.set(job, performance.now());
  q.push(job);
  console.log(`Queued ${job.type} job ${job.jobId}`);
};
q.drain(() => {
  console.log(QUEUE_EMPTY_MESSAGE);
});

// Jobs the daily schedule queued. Only these check in with Sentry's cron monitor: a scan that
// follows a voter import says nothing about whether the schedule is running.
const scheduledScans = new WeakSet<WorkerJob>();

const recurringBoeSchedule = resolveRecurringBoeFlaggingSchedule();
const stopRecurringBoeScheduler = startRecurringBoeFlaggingSchedule({
  schedule: recurringBoeSchedule,
  enqueueJob: (job) => {
    scheduledScans.add(job);
    enqueueJob(job);
  },
});

if (recurringBoeSchedule.enabled) {
  console.log(
    `Recurring BOE eligibility re-scan enabled (interval=${String(
      recurringBoeSchedule.intervalHours
    )}h, initialDelay=${String(recurringBoeSchedule.initialDelayMinutes)}m${
      recurringBoeSchedule.termId
        ? `, termId=${recurringBoeSchedule.termId}`
        : ''
    })`
  );
} else {
  console.log('Recurring BOE eligibility re-scan disabled by configuration');
}

const app = express();
const PORT = reportServerPort();

const callbackUrlResult = z.string().url('Callback URL must be a valid URL').safeParse(
  process.env.CALLBACK_URL || 'http://localhost:3000/api/reportComplete'
);

if (!callbackUrlResult.success) {
  console.error('Invalid CALLBACK_URL:', callbackUrlResult.error);
  // Thrown rather than exiting here, so Sentry hears about it before the process ends.
  throw new Error('Invalid CALLBACK_URL');
}

const CALLBACK_URL = callbackUrlResult.data;

if (!process.env.START_JOB_SECRET) {
  console.error('START_JOB_SECRET is not set, so every /start-job request will be refused');
}

app.use(express.static(path.join(__dirname, '../public')));

// Public: anyone can read this, so it holds nothing but the commit and the start time.
app.get('/version', (_req: Request, res: Response) => {
  res.json(version);
});

app.post(
  '/start-job',
  // Without `inflate: false`, a Content-Encoding header would unzip the body before the signature check.
  express.raw({ type: 'application/json', limit: '2mb', inflate: false }),
  async (req: Request, res: Response) => {
    // Refusals aren't sent to Sentry: anyone can cause them.
    if (
      !isStartJobSigned(
        {
          body: req.body,
          timestamp: req.get('x-webhook-timestamp'),
          signature: req.get('x-webhook-signature'),
        },
        process.env.START_JOB_SECRET
      )
    ) {
      console.warn('Refused a /start-job request without a valid signature');
      return res.status(401).json({ error: 'Invalid signature' });
    }

    try {
      console.log('received request');
      const decompressedBuffer = gunzipJob(req.body);
      console.log('decompressed gzip');
      const jsonString = decompressedBuffer.toString('utf-8');
      const rawRequestData = JSON.parse(jsonString);

      // Validate the request data using the enriched schema
      const validationResult =
        enrichedReportDataSchema.safeParse(rawRequestData);

      if (!validationResult.success) {
        console.log('Validation errors:', validationResult.error.issues);
      }

      if (!validationResult.success) {
        console.error('Invalid request data:', validationResult.error);
        const { error, job } = invalidStartJobBody(
          rawRequestData,
          validationResult.error.issues
        );
        captureFailure(error, { failure: 'start_job', job });
        return res.status(400).json({
          error: 'Invalid request data',
          details: validationResult.error.issues,
        });
      }

      const requestData: EnrichedReportData = validationResult.data;

      const trace = validSentryTrace(req.get('sentry-trace'));
      if (trace) requestTraces.set(requestData, trace);

      const jobsAhead = q.length();

      enqueueJob(requestData);

      res.status(200).json({
        success: true,
        message: 'Job started successfully',
        numJobs: jobsAhead,
      });
    } catch (error) {
      console.error('Error handling /start-job request:', error);
      captureFailure(error, { failure: 'start_job' });
      if (isTooLarge(error)) {
        return res.status(413).json({
          error: `Job is over ${MAX_JOB_JSON_BYTES} bytes unzipped`,
        });
      }
      res.status(500).json({ error: 'Failed to start job' });
    }
  }
);

// A body express.raw rejects never reaches the signature check above, so anyone can cause its 4xx errors
// (over the size limit, for example). They go to the log only. If the frontend sent the job, it reports
// the refusal to Sentry itself.
app.use(
  '/start-job',
  (error: unknown, _req: Request, _res: Response, next: NextFunction) => {
    const status = (error as { status?: unknown } | null)?.status;
    const isClientError =
      typeof status === 'number' && status >= 400 && status < 500;
    if (!isClientError) captureFailure(error, { failure: 'start_job' });
    next(error);
  }
);

type XLSXReportData = Extract<
  EnrichedReportData,
  { type: 'ldCommittees' | 'committeeRoster' | 'voterList' }
>;

function extractXLSXConfig(jobData: XLSXReportData) {
  return {
    selectedFields: jobData.includeFields as VoterRecordField[],
    includeCompoundFields: jobData.xlsxConfig?.includeCompoundFields ?? { name: true, address: true },
    columnOrder: jobData.xlsxConfig?.columnOrder,
    columnHeaders: jobData.xlsxConfig?.columnHeaders,
  };
}

async function processJob(jobData: WorkerJob) {
  const finishScanCheckIn = scheduledScans.has(jobData)
    ? startScanCheckIn(recurringBoeSchedule.intervalHours)
    : undefined;

  const trace = requestTraces.get(jobData);
  const traceHeaders: Record<string, string> = trace
    ? { 'sentry-trace': trace }
    : {};

  // When the success callback can't be sent, the catch below tries an error callback, which
  // usually fails the same way. That is one failure, so only the first is reported.
  let callbackFailed = false;
  const onCallbackFailure = (error: unknown) => {
    if (callbackFailed) return;
    callbackFailed = true;
    captureFailure(error, { failure: 'callback', job: jobData });
  };

  try {
    let fileName = '';
    let metadata: ReportCompleteWebhookPayload['metadata'];
    const { reportAuthor, jobId } = jobData;
    const shouldSendCallback = jobData.type !== 'boeEligibilityFlagging';

    if (jobData.type === 'ldCommittees' || jobData.type === 'committeeRoster') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      console.log('Fetching committee data from database...');
      const committeeData =
        jobData.type === 'committeeRoster'
          ? await timeStage('database', () =>
              fetchCommitteeRosterData(
                jobData.scope,
                jobData.cityTown,
                jobData.legDistrict,
              ),
            )
          : await timeStage('database', fetchCommitteeData);
      const payload = await timeStage('build', () =>
        mapCommitteesToReportShape(committeeData),
      );
      console.log(`Fetched ${payload.length} committee groups from database`);
      const rosterConfig =
        jobData.type === 'committeeRoster'
          ? buildCommitteeRosterReportConfig(jobData)
          : undefined;

      if (jobData.format === 'xlsx') {
        console.log('Generating committee report as XLSX...');
        const xlsxConfig = rosterConfig?.xlsx ?? extractXLSXConfig(jobData);
        await generateUnifiedXLSXAndUpload(
          payload,
          fileName,
          xlsxConfig,
          'ldCommittees'
        );
      } else {
        console.log('Processing committee report as PDF...');
        const html = await timeStage('build', () =>
          generateCommitteeReportHTMLChunks(payload, rosterConfig?.pdfColumns),
        );
        await generatePDFAndUpload(html, true, fileName);
      }
    } else if (jobData.type === 'voterList') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      console.log('Processing voter list report as XLSX...');
      const xlsxConfig = extractXLSXConfig(jobData);

      console.log('Fetching voter records using search query...');
      // Don't hold the Prisma rows in a variable: they'd stay alive next to the converted copies
      // for the whole export, and a 20,000-row export has to fit under the heap cap in
      // ecosystem.config.js.
      const apiRecords = (
        await timeStage('database', () => fetchVoterRecords(jobData.searchQuery))
      ).map(convertPrismaVoterRecordToAPI);
      console.log(`Found ${apiRecords.length} voter records`);

      await generateUnifiedXLSXAndUpload(
        apiRecords,
        fileName,
        xlsxConfig,
        'voterList'
      );
    } else if (jobData.type === 'designatedPetition') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      console.log('Processing designated petition form...');
      const petitionResult = await processPetitionJob(jobData.payload, fileName, {
        generateHTML,
        generatePDFAndUpload,
      });
      metadata = petitionResult.metadata;
    } else if (jobData.type === 'absenteeReport') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);

      await processAbsenteeReport(fileName, jobId, jobData.csvFileKey);
    } else if (jobData.type === 'voterImport') {
      console.log('Processing voter import...');

      const voterImportResult = await processVoterImportJob(jobData, {
        processVoterImport,
        enqueueJob,
      });

      // For voter import, we don't generate a file to download, so fileName is empty
      fileName = '';

      // Store statistics in metadata for webhook
      metadata = voterImportResult.metadata;
      if (voterImportResult.followUpJobs.length > 0) {
        console.log(
          `Enqueuing ${String(voterImportResult.followUpJobs.length)} follow-up job(s) after voter import ${jobId}`
        );
      }
    } else if (jobData.type === 'signInSheet') {
      // TODO: Add integration test for processJob signInSheet handler producing PDF
      fileName = generateReportFilename(jobData.name, jobData.type, 'pdf', reportAuthor);
      const { scope, cityTown, legDistrict, meetingName, meetingDate } = jobData;

      if (scope === 'jurisdiction' && (cityTown == null || cityTown === '')) {
        throw new Error('cityTown is required when scope is jurisdiction');
      }

      console.log('Fetching sign-in sheet data...');
      const data = await timeStage('database', () =>
        fetchSignInSheetData(scope, cityTown, legDistrict),
      );
      console.log(`Fetched ${data.length} committees for sign-in sheet`);
      const contactInfoDate = formatContactInfoDate(
        await timeStage('database', fetchLatestVoterImportCompletedAt),
        new Date(),
      );
      const html = await timeStage('build', () =>
        generateSignInSheetHTMLChunks(data, {
          ...resolveSignInSheetTitleScope({ scope, cityTown, legDistrict }),
          meetingName,
          meetingDate,
          contactInfoDate,
        }),
      );
      await generatePDFAndUpload(html, false, fileName, {
        format: 'Legal',
        landscape: true,
      });
    } else if (jobData.type === 'designationWeightSummary') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      const { scope, cityTown, legDistrict } = jobData;

      if (scope === 'jurisdiction' && (cityTown == null || cityTown === '')) {
        throw new Error('cityTown is required when scope is jurisdiction');
      }

      const scopeDescription =
        scope === 'countywide'
          ? 'Countywide'
          : cityTown === 'ROCHESTER' && legDistrict != null
            ? `${cityTown} LD ${legDistrict.toString().padStart(2, '0')}`
            : cityTown ?? 'Jurisdiction';

      console.log('Fetching designation weight data...');
      const data = await timeStage('database', () =>
        fetchDesignationWeights(scope, cityTown, legDistrict),
      );
      console.log(`Fetched ${data.length} committees for designation weight summary`);

      if (jobData.format === 'xlsx') {
        await generateDesignationWeightSummaryXLSXAndUpload(data, scope, fileName);
      } else {
        const html = await timeStage('build', () =>
          generateDesignationWeightSummaryHTML(
            data,
            scope,
            scopeDescription,
            reportAuthor,
          ),
        );
        await generatePDFAndUpload(html, true, fileName, {
          format: 'Letter',
          landscape: true,
        });
      }
    } else if (jobData.type === 'vacancyReport') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      const { scope, cityTown, legDistrict, vacancyFilter } = jobData;

      if (scope === 'jurisdiction' && (cityTown == null || cityTown === '')) {
        throw new Error('cityTown is required when scope is jurisdiction');
      }

      const vacancyRows = await timeStage('database', () =>
        fetchVacancyData(scope, vacancyFilter, cityTown, legDistrict),
      );
      if (jobData.format === 'xlsx') {
        await generateVacancyReportXLSXAndUpload(vacancyRows, fileName);
      } else {
        const html = await timeStage('build', () =>
          generateVacancyReportHTML(vacancyRows, reportAuthor),
        );
        await generatePDFAndUpload(html, true, fileName);
      }
    } else if (jobData.type === 'changesReport') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      const { scope, cityTown, legDistrict, dateFrom, dateTo } = jobData;

      if (!dateFrom || !dateTo) {
        throw new Error('dateFrom and dateTo are required for changes report');
      }
      if (scope === 'jurisdiction' && (cityTown == null || cityTown === '')) {
        throw new Error('cityTown is required when scope is jurisdiction');
      }

      const changesRows = await timeStage('database', () =>
        fetchChangesData(scope, dateFrom, dateTo, cityTown, legDistrict, {
          includePetitionOutcomes: jobData.includePetitionOutcomes,
        }),
      );
      if (jobData.format === 'xlsx') {
        await generateChangesReportXLSXAndUpload(changesRows, fileName);
      } else {
        const html = await timeStage('build', () =>
          generateChangesReportHTML(changesRows, dateFrom, dateTo, reportAuthor),
        );
        await generatePDFAndUpload(html, true, fileName);
      }
    } else if (jobData.type === 'petitionOutcomesReport') {
      fileName = generateReportFilename(jobData.name, jobData.type, jobData.format, reportAuthor);
      const { scope, cityTown, legDistrict } = jobData;

      if (scope === 'jurisdiction' && (cityTown == null || cityTown === '')) {
        throw new Error('cityTown is required when scope is jurisdiction');
      }

      const petitionRows = await timeStage('database', () =>
        fetchPetitionOutcomesData(scope, cityTown, legDistrict),
      );
      if (jobData.format === 'xlsx') {
        await generatePetitionOutcomesReportXLSXAndUpload(
          petitionRows,
          fileName,
        );
      } else {
        const html = await timeStage('build', () =>
          generatePetitionOutcomesReportHTML(petitionRows, reportAuthor),
        );
        await generatePDFAndUpload(html, true, fileName);
      }
    } else if (jobData.type === 'boeEligibilityFlagging') {
      console.log(
        `Processing BOE eligibility flagging job ${jobId} (source report: ${jobData.sourceReportId ?? 'n/a'})`
      );
      await runBoeEligibilityFlagging(prisma, {
        termId: jobData.termId,
        sourceReportId: jobData.sourceReportId,
      });
      finishScanCheckIn?.('ok');
    } else {
      throw new Error('Unknown job type');
    }

    if (shouldSendCallback) {
      // Create callback payload
      const callbackPayloadData: ReportCompleteWebhookPayload = {
        success: true,
        type: jobData.type,
        url: fileName || undefined, // Empty string becomes undefined for voter imports
        jobId,
        ...(metadata ? { metadata } : {}),
        timings: currentJobTimings(),
      };
      const callbackPayload = JSON.stringify(callbackPayloadData);

      // Create new webhook signature for the callback payload
      const webhookSecret = process.env.WEBHOOK_SECRET;
      const callbackSignature = webhookSecret
        ? createWebhookSignature(callbackPayload, webhookSecret)
        : undefined;

      const callbackHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...traceHeaders,
      };
      if (callbackSignature) {
        callbackHeaders['x-webhook-signature'] = callbackSignature;
      }
      console.log('calling callback url for report complete');

      await postReportCallback(
        CALLBACK_URL,
        callbackHeaders,
        callbackPayload,
        onCallbackFailure
      );
      console.log('done');
    }
  } catch (error) {
    console.error('Error processing job:', error);
    if (!callbackFailed) {
      captureFailure(error, { failure: 'job', job: jobData });
    }
    finishScanCheckIn?.('error');
    const shouldSendCallback = jobData.type !== 'boeEligibilityFlagging';
    if (!shouldSendCallback) {
      return;
    }

    // Create error callback payload
    const errorCallbackPayloadData: ReportCompleteWebhookPayload = {
      ...jobFailedPayload(jobData.jobId, error as Error),
      timings: currentJobTimings(),
    };
    const errorCallbackPayload = JSON.stringify(errorCallbackPayloadData);

    // Create new webhook signature for the error callback payload
    const webhookSecret = process.env.WEBHOOK_SECRET;
    const errorCallbackSignature = webhookSecret
      ? createWebhookSignature(errorCallbackPayload, webhookSecret)
      : undefined;

    const errorCallbackHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...traceHeaders,
    };
    if (errorCallbackSignature) {
      errorCallbackHeaders['x-webhook-signature'] = errorCallbackSignature;
    }

    console.log('calling callback url on error: ', errorCallbackPayload);
    await postReportCallback(
      CALLBACK_URL,
      errorCallbackHeaders,
      errorCallbackPayload,
      onCallbackFailure
    );
    console.log('done');
  }
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server is running on http://0.0.0.0:${PORT}`);
  console.log(QUEUE_EMPTY_MESSAGE);
});

process.on('beforeExit', () => {
  stopRecurringBoeScheduler();
});
