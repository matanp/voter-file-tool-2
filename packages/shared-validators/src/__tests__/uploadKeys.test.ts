import { generateReportSchema } from '../schemas/report';

const year = new Date().getFullYear();
const voterImport = {
  type: 'voterImport',
  format: 'txt',
  fileKey: 'voter-file-uploads/1-voters.txt',
  fileName: 'voters.txt',
  year,
  recordEntryNumber: 1,
};
const absentee = {
  type: 'absenteeReport',
  format: 'xlsx',
  csvFileKey: 'csv-uploads/1-data.csv',
};
const accepts = (body: unknown) => generateReportSchema.safeParse(body).success;

describe('generateReportSchema upload keys', () => {
  it('accepts the keys the upload routes issue', () => {
    expect(accepts(voterImport)).toBe(true);
    expect(accepts(absentee)).toBe(true);
  });

  it.each([
    '',
    'voter-file-uploads/',
    'voter-file-uploads/..',
    'voter-file-uploads/../x',
    'voter-file-uploads/a/b.txt',
    'x/voter-file-uploads/a.txt',
    'resignation-letters/staging/a.pdf',
    'someone/voterList/report.xlsx',
    'csv-uploads/1-data.csv',
  ])('refuses voter import key "%s"', (fileKey) => {
    expect(accepts({ ...voterImport, fileKey })).toBe(false);
  });

  it.each(['', 'voter-file-uploads/1-voters.txt', 'csv-uploads/../x'])(
    'refuses absentee key "%s"',
    (csvFileKey) => {
      expect(accepts({ ...absentee, csvFileKey })).toBe(false);
    },
  );
});

describe('generateReportSchema voter import year', () => {
  it.each([
    [-2, false],
    [-1, true],
    [1, true],
    [2, false],
  ])('this year %i: accepted %s', (offset, accepted) => {
    expect(accepts({ ...voterImport, year: year + offset })).toBe(accepted);
  });
});
