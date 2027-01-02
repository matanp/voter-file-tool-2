import type { Readable } from 'node:stream';
import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import ReactDOMServer from 'react-dom/server';
import * as XLSX from 'xlsx';
import type { PetitionOutcomeRow } from '../committeeMappingHelpers';
import PetitionOutcomesReport from '../components/PetitionOutcomesReport';
import { generatePetitionOutcomesReportXLSXAndUpload } from '../xlsxGenerator';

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

const dated: PetitionOutcomeRow = {
  committeeListId: 1,
  cityTown: 'BRIGHTON',
  legDistrict: 16,
  electionDistrict: 1,
  seatNumber: 1,
  candidateName: 'Test Candidate',
  voteCount: 10,
  outcome: 'Won',
  primaryDate: calendarDateSchema.parse('2026-06-23'),
};
const undated: PetitionOutcomeRow = { ...dated, seatNumber: 2, primaryDate: null };

describe('petition outcomes primary date', () => {
  it('reads "Jun 23, 2026" in the PDF, and a dash when there is none', () => {
    const html = ReactDOMServer.renderToStaticMarkup(
      <PetitionOutcomesReport rows={[dated, undated]} reportAuthor="Tester" />,
    );
    const lastCells = [...html.matchAll(/<td[^>]*>([^<]*)<\/td><\/tr>/g)].map((match) => match[1]);
    expect(lastCells).toEqual(['Jun 23, 2026', '—']);
  });

  it('stays YYYY-MM-DD text in the XLSX, so sorting the column sorts by date', async () => {
    await generatePetitionOutcomesReportXLSXAndUpload([dated, undated], 'f.xlsx');

    const workbook = XLSX.read(uploaded, { type: 'buffer' });
    const cell = (address: string): XLSX.CellObject | undefined =>
      workbook.Sheets['Petition Outcomes']![address];
    expect(cell('H1')?.v).toBe('Primary Date');
    expect(cell('H2')).toMatchObject({ t: 's', v: '2026-06-23' });
    expect(cell('H3')?.v ?? '').toBe('');
  });
});
