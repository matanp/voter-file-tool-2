import { z } from 'zod';
import { adminDateSchema } from '../calendarDate';

/** Shared create/update payload for committee terms (label + calendar dates). */
export const committeeTermFieldsSchema = z.object({
  label: z.string().trim().min(1, 'Label is required'),
  startDate: adminDateSchema,
  endDate: adminDateSchema,
});

export const createTermSchema = committeeTermFieldsSchema;
export const updateTermSchema = committeeTermFieldsSchema;

export type CommitteeTermFields = z.infer<typeof committeeTermFieldsSchema>;
