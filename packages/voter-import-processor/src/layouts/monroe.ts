import { exampleVoterRecord } from '../voterRecordProcessor';
import { defineLayout, type VoterField } from './defineLayout';

const columns = Object.keys(exampleVoterRecord) as VoterField[];

/**
 * The Monroe County Board of Elections' county file, 2020 and later. Its older files have no
 * email column, which moves every later one.
 */
export const monroeLayout = defineLayout({
  columns,
  hasHeader: false,
  // One vote-history column per recent election follows, 11 or 12 in the files seen. The
  // county's 2020 description of the file lists up to 15.
  maxColumns: columns.length + 15,
  fields: Object.fromEntries(
    columns.map((column) => [column, column]),
  ) as Record<VoterField, VoterField>,
  voterId: /^\d{9}$/,
  blankDates: [],
  blankWardIsNoDistrict: false,
  status: null,
});
