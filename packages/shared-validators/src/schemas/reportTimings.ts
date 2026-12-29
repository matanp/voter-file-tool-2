import { z } from 'zod';

const count = z.number().int().nonnegative();

const stageTimingSchema = z.object({
  ms: count,
  /** How many times the stage ran: a sliced PDF launches Chrome once per slice. */
  count,
});

/** In the order they run. They never overlap within a job, so they add up to at most its total. */
const stagesSchema = z.object({
  readFile: stageTimingSchema,
  database: stageTimingSchema,
  build: stageTimingSchema,
  chromeLaunch: stageTimingSchema,
  setContent: stageTimingSchema,
  print: stageTimingSchema,
  chromeClose: stageTimingSchema,
  merge: stageTimingSchema,
  upload: stageTimingSchema,
});

/** A part of a report job that the report server times. */
export type ReportStage = keyof z.infer<typeof stagesSchema>;

export const REPORT_STAGES = stagesSchema.keyof().options;

/**
 * Only fixed names and whole numbers, so nothing in it can hold voter data. Other keys are
 * dropped, which also lets the report server send a stage the frontend doesn't know yet.
 */
export const reportTimingsSchema = z.object({
  /**
   * From the report server accepting the job to starting it. A voter import that waits for
   * another import has already started, so that wait is in `totalMs`.
   */
  queueMs: count,
  /** From starting the job to sending its callback. */
  totalMs: count,
  /** Slices the PDF was printed in. Missing for other files. */
  slices: count.optional(),
  /** Only the stages that finished. */
  stages: stagesSchema.partial(),
});

export type ReportTimings = z.infer<typeof reportTimingsSchema>;
