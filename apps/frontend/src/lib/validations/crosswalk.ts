/**
 * SRS 3.7 — Validation schemas for LTED Crosswalk admin API.
 */

import { z } from "zod";
import {
  LEG_DISTRICT_SENTINEL,
  legDistrictFromWard,
} from "@voter-file-tool/shared-validators";

/** Coercion would read a blank as 0, which here means "no district". */
const blankAsMissing = (value: unknown) =>
  value === null || (typeof value === "string" && value.trim() === "")
    ? undefined
    : value;

/** A ward as typed (0 for none) or as stored (-1 for none). */
const legDistrict = z.coerce
  .number()
  .int()
  .min(LEG_DISTRICT_SENTINEL)
  .transform(legDistrictFromWard);

export const crosswalkUpsertSchema = z.object({
  cityTown: z.string().trim().min(1),
  legDistrict: z.preprocess(blankAsMissing, legDistrict),
  electionDistrict: z.coerce.number().int().min(0),
  stateAssemblyDistrict: z.string().trim().min(1),
  stateSenateDistrict: z.string().trim().optional(),
  congressionalDistrict: z.string().trim().optional(),
  countyLegDistrict: z.string().trim().optional(),
});

export const crosswalkListQuerySchema = z.object({
  cityTown: z.string().trim().optional(),
  legDistrict: z.preprocess(blankAsMissing, legDistrict.optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
