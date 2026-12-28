import * as XLSX from 'xlsx';
import {
  calendarDateSchema,
  convertPrismaVoterRecordToAPI,
} from '@voter-file-tool/shared-validators';
import type { VoterRecord } from '@voter-file-tool/shared-prisma';
import { generateUnifiedXLSXAndUpload } from '../xlsxGenerator';
import { calendarDateCell } from '../utils/xlsxUtils';

const uploadXLSXBufferMock = jest.fn<Promise<void>, [Buffer, string]>();

jest.mock('../utils/xlsxUtils', () => ({
  ...jest.requireActual<object>('../utils/xlsxUtils'),
  uploadXLSXBuffer: (buffer: Buffer, fileName: string) =>
    uploadXLSXBufferMock(buffer, fileName),
}));

const cell = (day: string) => calendarDateCell(calendarDateSchema.parse(day));

/** An exported voter; the export reads only these fields. */
const voter = (dob: string | null, registered: string | null) =>
  convertPrismaVoterRecordToAPI({
    VRCNUM: 'TEST1',
    DOB: dob ? new Date(dob) : null,
    lastUpdate: null,
    originalRegDate: registered ? new Date(registered) : null,
  } as VoterRecord);

function uploadedSheet(): XLSX.WorkSheet {
  const [buffer] = uploadXLSXBufferMock.mock.calls[0]!;
  const workbook = XLSX.read(buffer, { type: 'buffer', cellNF: true });
  return workbook.Sheets[workbook.SheetNames[0]!]!;
}

const config = {
  selectedFields: ['DOB' as const, 'originalRegDate' as const],
  includeCompoundFields: { name: false, address: false },
};

beforeEach(() => {
  uploadXLSXBufferMock.mockReset().mockResolvedValue(undefined);
});

describe('calendarDateCell', () => {
  // The serial numbers Excel itself gives these days.
  it.each([
    ['1900-01-01', 1],
    ['1900-02-28', 59],
    ['1900-03-01', 61],
    ['1985-03-14', 31120],
    ['2000-02-29', 36585],
  ])('stores %s as serial number %d', (day, serial) => {
    expect(cell(day)).toEqual({ t: 'n', v: serial, z: 'yyyy-mm-dd' });
  });

  it('keeps a day before 1900 as text', () => {
    expect(cell('1899-12-31')).toBe('1899-12-31');
  });
});

describe('voter dates in an Excel export', () => {
  it('writes real dates on the stored UTC day, whatever its time of day', async () => {
    await generateUnifiedXLSXAndUpload(
      [
        voter('1985-03-14T00:00:00.000Z', '1985-07-01T07:00:00.000Z'),
        voter('1985-03-14T08:00:00.000Z', '1850-01-01T07:52:58.000Z'),
        voter(null, null),
      ],
      'voters.xlsx',
      config,
      'voterList'
    );

    const sheet = uploadedSheet();
    expect(sheet.A2).toMatchObject({ t: 'n', v: 31120, z: 'yyyy-mm-dd', w: '1985-03-14' });
    expect(sheet.A3).toMatchObject({ t: 'n', v: 31120, w: '1985-03-14' });
    expect(sheet.B2).toMatchObject({ t: 'n', w: '1985-07-01' });
    expect(sheet.B3).toMatchObject({ t: 's', v: '1850-01-01' });
    expect(sheet.A4?.v ?? '').toBe('');
  });

  it('does the same for committee members', async () => {
    await generateUnifiedXLSXAndUpload(
      [
        {
          cityTown: 'ROCHESTER',
          legDistrict: 17,
          committees: { '6': [voter('1985-03-14T00:00:00.000Z', null)] },
        },
      ],
      'committees.xlsx',
      config,
      'ldCommittees'
    );

    expect(uploadedSheet().A2).toMatchObject({ t: 'n', v: 31120, w: '1985-03-14' });
  });
});
