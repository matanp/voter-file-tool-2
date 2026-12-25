import { CsvProcessor } from '../utils/csvProcessor';

const load = (csv: string) =>
  new CsvProcessor(csv, ['Name', 'Voter ID'], () => ({
    Name: '',
    'Voter ID': '',
  })).loadData();

describe('CsvProcessor', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads an Excel export that starts with a byte order mark', async () => {
    const { rows } = await load(
      '\uFEFFName,Voter ID\r\n"Doe, Jane", 123 \r\n\r\n'
    );
    expect(rows).toEqual([{ Name: 'Doe, Jane', 'Voter ID': '123' }]);
  });

  it('keeps a __proto__ column out of the rows', async () => {
    const { rows } = await load('__proto__,Name,Voter ID\nx,Jane Doe,123\n');
    expect(rows).toEqual([{ Name: 'Jane Doe', 'Voter ID': '123' }]);
    expect(Object.keys(rows[0])).toEqual(['Name', 'Voter ID']);
    expect(Object.getPrototypeOf(rows[0])).toBe(Object.prototype);
  });

  it('names the headers a file is missing', async () => {
    await expect(load('Name\nJane Doe\n')).rejects.toThrow(
      'CSV file is missing required headers: Voter ID'
    );
  });
});
