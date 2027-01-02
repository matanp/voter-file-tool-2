import type { Readable } from 'node:stream';
import * as XLSX from 'xlsx';
import { AbsenteeReportExporter } from '../reportProcessors/absentee/AbsenteeReportExporter';
import type { AbsenteeStatisticsResult } from '../reportProcessors/absentee/AbsenteeStatisticsCalculator';
import {
  generateChangesReportXLSXAndUpload,
  generateDesignationWeightSummaryXLSXAndUpload,
  generatePetitionOutcomesReportXLSXAndUpload,
  generateUnifiedXLSXAndUpload,
  generateVacancyReportXLSXAndUpload,
} from '../xlsxGenerator';

let uploaded: Buffer;
jest.mock('../s3Utils', () => ({
  uploadFileToR2: async (stream: Readable) => {
    uploaded = Buffer.concat(await stream.toArray());
    return true;
  },
}));

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

// Only the lists the exporter walks; the rest of the type doesn't affect the file format.
const noAbsentees = {
  totalRecords: 0,
  summaryMetrics: { requested: 0, ballotsSent: 0, ballotsReturned: 0, returnRate: 0 },
  statistics: [],
  deliveryMethodStatistics: [],
  stSenStatistics: [],
  stLegStatistics: [],
  countyLegStatistics: [],
  dailyReturnCurve: [],
} as unknown as AbsenteeStatisticsResult;

const committees = [
  { cityTown: 'ROCHESTER', legDistrict: 17, committees: {} },
  { cityTown: 'GREECE', legDistrict: 50, committees: {} },
];

const STORED = 0;
const DEFLATED = 8;

/** The compression method of every file in a zip, read from its central directory. */
function zipMethods(zip: Buffer): number[] {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  let at = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    const method = zip.readUInt16LE(at + 10);
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    return method;
  });
}

describe.each([
  ['voter list', () => generateUnifiedXLSXAndUpload([], 'f', {}, 'voterList')],
  ['committees', () => generateUnifiedXLSXAndUpload(committees, 'f', {}, 'ldCommittees')],
  ['weight summary', () => generateDesignationWeightSummaryXLSXAndUpload([], 'countywide', 'f')],
  ['vacancy', () => generateVacancyReportXLSXAndUpload([], 'f')],
  ['changes', () => generateChangesReportXLSXAndUpload([], 'f')],
  ['petition outcomes', () => generatePetitionOutcomesReportXLSXAndUpload([], 'f')],
  ['absentee', () => new AbsenteeReportExporter().exportToXLSX(noAbsentees, 'f')],
])('the %s workbook', (_, generate) => {
  it('is built from dense sheets', async () => {
    const append = jest.spyOn(XLSX.utils, 'book_append_sheet');
    await generate();
    expect(append).toHaveBeenCalled();
    for (const [, sheet] of append.mock.calls) expect(sheet['!data']).toBeInstanceOf(Array);
  });

  it('is compressed', async () => {
    await generate();
    const methods = zipMethods(uploaded);
    expect(methods).toContain(DEFLATED);
    expect(methods).not.toContain(STORED);
  });
});
