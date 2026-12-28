import type { Readable } from 'node:stream';
import * as XLSX from 'xlsx';
import { AbsenteeReportExporter } from '../reportProcessors/absentee/AbsenteeReportExporter';
import type { AbsenteeStatisticsResult } from '../reportProcessors/absentee/AbsenteeStatisticsCalculator';
import {
  generateChangesReportXLSXAndUpload,
  generatePetitionOutcomesReportXLSXAndUpload,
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

it.each([
  ['vacancy', () => generateVacancyReportXLSXAndUpload([], 'f'), ['Vacancy Report']],
  ['changes', () => generateChangesReportXLSXAndUpload([], 'f'), ['Changes']],
  ['petition outcomes', () => generatePetitionOutcomesReportXLSXAndUpload([], 'f'), ['Petition Outcomes']],
  [
    'absentee',
    () => new AbsenteeReportExporter().exportToXLSX(noAbsentees, 'f'),
    [
      'Diagnostics',
      // Excel allows no slash in a sheet name.
      'WardTown Details',
      'Delivery Method Details',
      'State Senate Details',
      'State Legislature Details',
      'County Legislature Details',
      'Daily Return Curve',
    ],
  ],
])('names the sheets of the %s workbook', async (_, generate, names) => {
  await generate();
  expect(XLSX.read(uploaded).SheetNames).toEqual(names);
});
