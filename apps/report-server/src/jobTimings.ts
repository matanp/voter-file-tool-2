import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  ReportStage,
  ReportTimings,
} from '@voter-file-tool/shared-validators';

type RunningJob = {
  queueMs: number;
  startedAt: number;
  slices?: number;
  stages: Map<ReportStage, { ms: number; count: number }>;
};

// Two jobs run at once, so each one's timings follow its own async calls.
const running = new AsyncLocalStorage<RunningJob>();

/** Runs a job so that the stages inside it are timed. `queuedAt` is a `performance.now()` reading. */
export function withJobTimings<T>(queuedAt: number, job: () => T): T {
  const startedAt = performance.now();
  return running.run(
    { queueMs: startedAt - queuedAt, startedAt, stages: new Map() },
    job
  );
}

/**
 * Starts timing a stage and returns the call that ends it. A stage that throws before that call
 * isn't recorded. Don't start one inside another: their times are added up.
 */
export function startStage(stage: ReportStage): () => void {
  const job = running.getStore();
  if (!job) return () => {};
  const startedAt = performance.now();
  return () => {
    const soFar = job.stages.get(stage) ?? { ms: 0, count: 0 };
    job.stages.set(stage, {
      ms: soFar.ms + performance.now() - startedAt,
      count: soFar.count + 1,
    });
  };
}

/** Times `work` as one run of a stage. */
export async function timeStage<T>(
  stage: ReportStage,
  work: () => T | Promise<T>
): Promise<T> {
  const end = startStage(stage);
  const result = await work();
  end();
  return result;
}

export function recordSlices(slices: number): void {
  const job = running.getStore();
  if (job) job.slices = slices;
}

/** The running job's timings so far, or undefined outside `withJobTimings`. */
export function currentJobTimings(): ReportTimings | undefined {
  const job = running.getStore();
  if (!job) return undefined;
  const stages: ReportTimings['stages'] = {};
  for (const [stage, { ms, count }] of job.stages) {
    stages[stage] = { ms: Math.round(ms), count };
  }
  return {
    queueMs: Math.round(job.queueMs),
    totalMs: Math.round(performance.now() - job.startedAt),
    ...(job.slices === undefined ? {} : { slices: job.slices }),
    stages,
  };
}
