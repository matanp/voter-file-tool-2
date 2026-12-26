import * as XLSX from 'xlsx';
import { generateDesignationWeightSummaryXLSXAndUpload } from '../xlsxGenerator';
import type { DesignationWeightSummary } from '../committeeMappingHelpers';

const uploadXLSXBufferMock = jest.fn<Promise<void>, [Buffer, string]>();

jest.mock('../utils/xlsxUtils', () => ({
  ...jest.requireActual<object>('../utils/xlsxUtils'),
  uploadXLSXBuffer: (buffer: Buffer, fileName: string) =>
    uploadXLSXBufferMock(buffer, fileName),
}));

/** Four seats, the first `petitioned` of them petitioned; seats 1 and 2 filled. */
function committee(
  electionDistrict: number,
  ltedWeight: number | null,
  petitioned: number,
): DesignationWeightSummary {
  const seats = [1, 2, 3, 4].map((seatNumber) => {
    const isPetitioned = seatNumber <= petitioned;
    const isOccupied = seatNumber <= 2;
    const contributes = isPetitioned && isOccupied && ltedWeight != null;
    return {
      seatNumber,
      isPetitioned,
      isOccupied,
      occupantMembershipType: isOccupied ? ('PETITIONED' as const) : null,
      seatWeight: ltedWeight,
      contributes,
      contributionWeight: contributes ? (ltedWeight ?? 0) : 0,
    };
  });
  return {
    committeeListId: electionDistrict,
    cityTown: 'ROCHESTER',
    legDistrict: 17,
    electionDistrict,
    ltedWeight,
    totalWeight: seats.reduce((sum, s) => sum + s.contributionWeight, 0),
    totalContributingSeats: seats.filter((s) => s.contributes).length,
    seats,
    missingWeightSeatNumbers:
      ltedWeight == null
        ? seats.filter((s) => s.isPetitioned).map((s) => s.seatNumber)
        : [],
  };
}

async function generatedSheets(
  summaries: DesignationWeightSummary[],
  scope: 'jurisdiction' | 'countywide',
): Promise<{ name: string; rows: unknown[][] }[]> {
  await generateDesignationWeightSummaryXLSXAndUpload(summaries, scope, 'weights.xlsx');
  expect(uploadXLSXBufferMock).toHaveBeenCalledTimes(1);
  const [buffer] = uploadXLSXBufferMock.mock.calls[0]!;
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  return workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name]!, { header: 1, defval: '' }),
  }));
}

const INCOMPLETE = 'Incomplete: some petitioned seats have no weight';

describe('generateDesignationWeightSummaryXLSXAndUpload', () => {
  beforeEach(() => {
    uploadXLSXBufferMock.mockReset().mockResolvedValue(undefined);
  });

  it('shows the per-seat LTED weight and the base weight for each ED', async () => {
    const sheets = await generatedSheets(
      [
        committee(1, 128.5, 4),
        committee(2, 80.75, 3),
        committee(3, null, 2),
      ],
      'jurisdiction',
    );
    expect(sheets.map((s) => s.name)).toEqual(['Weight Summary']);
    const [header, full, threeSeats, unweighted, subtotal, grandTotal] = sheets[0]!.rows;

    expect(header).toEqual([
      'City/Town',
      'Leg District',
      'Election District',
      'Total Seats',
      'Petitioned Seats',
      'Occupied Petitioned',
      'Vacant Petitioned',
      'Appointed',
      'LTED Weight',
      'Base Weight',
      'Designation Weight',
      'Notes',
    ]);
    expect(full).toEqual([
      'ROCHESTER', 17, '001', 4, 4, 2, 2, 0, '128.50', '514.00', '257.00', '',
    ]);
    // Base weight counts petitioned seats, filled or not: 80.75 x 3.
    expect(threeSeats?.slice(8, 11)).toEqual(['80.75', '242.25', '161.50']);
    // No LTED weight: both weight columns are blank, and the seats are listed.
    expect(unweighted?.slice(8)).toEqual(['', '', '0.00', '1, 2']);
    expect(subtotal?.[0]).toBe('Subtotal');
    expect(subtotal?.slice(8)).toEqual(['', '756.25', '418.50', INCOMPLETE]);
    expect(grandTotal?.[0]).toBe('Grand Total');
    expect(grandTotal?.slice(8)).toEqual(['', '756.25', '418.50', INCOMPLETE]);
  });

  it('opens a countywide file on a sheet with one row per LD or town', async () => {
    const [ltTown, detail] = await generatedSheets(
      [
        { ...committee(1, 10, 4), cityTown: 'GREECE', legDistrict: 50 },
        { ...committee(1, null, 2), cityTown: 'CHILI', legDistrict: 46 },
        committee(1, 128.5, 4),
      ],
      'countywide',
    );

    expect(ltTown!.name).toBe('Weight by LT-Town');
    expect(ltTown!.rows).toEqual([
      ['LT/Town', 'Base Weight', 'Current Weight', 'Notes'],
      ['LD 017', '514.00', '257.00', ''],
      ['CHILI', '0.00', '0.00', INCOMPLETE],
      ['GREECE', '40.00', '20.00', ''],
      ['Committee Grand Total', '554.00', '277.00', INCOMPLETE],
    ]);
    expect(detail!.name).toBe('Weight Summary');
  });
});
