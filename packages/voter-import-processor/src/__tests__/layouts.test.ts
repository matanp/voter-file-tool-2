import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { PrismaClient } from '@prisma/client';
import { VOTER_FILE_LAYOUT_IDS } from '@voter-file-tool/shared-validators';
import { voterFileLayouts } from '../layouts';
import { defineLayout, type VoterField } from '../layouts/defineLayout';
import { parseVoterFileFromStream } from '../parseVoterFile';
import { exampleVoterRecord } from '../voterRecordProcessor';

/** Files of invented people, in the counties' real formats. */
const fixture = (name: string) =>
  readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

type Row = Record<string, unknown>;

/** Imports `text` into a fake empty database, and returns what was written to it. */
async function importText(
  text: string,
  layout: 'monroe' | 'onondaga',
): Promise<{ voters: Row[]; dropdowns: Row; changedValues: Row }> {
  const voters: Row[] = [];
  let dropdowns: Row = {};
  const prisma = {
    voterRecordArchive: {
      deleteMany: () => Promise.resolve({ count: 0 }),
      createMany: () => Promise.resolve({}),
    },
    voterRecord: {
      findMany: () => Promise.resolve([]),
      createMany: ({ data }: { data: Row[] }) => {
        voters.push(...data);
        return Promise.resolve({});
      },
    },
    dropdownLists: {
      findMany: () => Promise.resolve([]),
      upsert: ({ create }: { create: Row }) => {
        dropdowns = create;
        return Promise.resolve({});
      },
    },
  } as unknown as PrismaClient;
  const { changedValues } = await parseVoterFileFromStream(
    Readable.from(Buffer.from(text)),
    2026,
    1,
    prisma,
    layout,
  );
  return { voters, dropdowns, changedValues };
}

/** A database that fails the test if anything touches it. */
const untouchable = new Proxy({} as PrismaClient, {
  get: (_target, property) => {
    throw new Error(`The import used prisma.${String(property)}`);
  },
});
const refusal = (text: string, layout: 'monroe' | 'onondaga') =>
  parseVoterFileFromStream(
    Readable.from(Buffer.from(text)),
    2026,
    1,
    untouchable,
    layout,
  ).then(
    () => 'imported',
    (error: Error) => `${error.name}: ${error.message}`,
  );

/** The message is saved and shown on the Reports page, so no value from a voter's row may be in it. */
const expectNoCellIn = (message: string, rows: string) => {
  const values = rows
    .split(/[\r\n,"]+/)
    .map((value) => value.trim())
    // Shorter ones, such as "A" and "50", are also ordinary parts of a sentence.
    .filter((value) => value.length > 3);
  expect(values.filter((value) => message.includes(value))).toEqual([]);
};

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'time').mockImplementation(() => undefined);
  jest.spyOn(console, 'timeEnd').mockImplementation(() => undefined);
});
afterEach(() => {
  delete process.env.DATABASE_COUNTY_CODE;
  jest.restoreAllMocks();
});

it('has a layout for every id', () => {
  expect(Object.keys(voterFileLayouts)).toEqual(VOTER_FILE_LAYOUT_IDS);
});

it.each([
  ['monroe', 'monroe.txt', 50, 3],
  ['onondaga', 'onondaga.csv', 89, 5],
] as const)(
  "skips blank lines and empty rows in %s's file",
  async (layout, file, columns, voterCount) => {
    if (layout === 'onondaga') process.env.DATABASE_COUNTY_CODE = '34';
    const text = fixture(file);
    expect(text.endsWith('\r\n')).toBe(true);
    // A spreadsheet saves an empty row as commas alone.
    const emptyRow = ','.repeat(columns - 1);

    const { voters } = await importText(
      `\r\n${text.replace('\r\n', `\r\n\r\n${emptyRow}\r\n`)}${emptyRow}\r\n \r\n\r\n`,
      layout,
    );
    expect(voters).toHaveLength(voterCount);
  },
);

describe("Monroe's file", () => {
  it('saves every column under its own name', async () => {
    const { voters, dropdowns, changedValues } = await importText(
      fixture('monroe.txt'),
      'monroe',
    );

    expect(voters).toHaveLength(3);
    expect(voters[0]).toEqual({
      VRCNUM: '990000001',
      latestRecordEntryYear: 2026,
      latestRecordEntryNumber: 1,
      hasDiscrepancy: false,
      lastName: "O'SAMPLE",
      firstName: 'ALEX',
      middleInitial: 'Q',
      suffixName: 'JR',
      houseNum: 123,
      street: 'SAMPLE ST',
      apartment: '4',
      halfAddress: '0',
      resAddrLine2: '',
      resAddrLine3: '',
      city: 'ROCHESTER',
      state: 'NY',
      zipCode: '14604',
      zipSuffix: '1234',
      telephone: '(585)555-0101',
      email: 'alex@example.org',
      mailingAddress1: '',
      mailingAddress2: '',
      mailingAddress3: '',
      mailingAddress4: '',
      mailingCity: '',
      mailingState: '',
      mailingZip: '',
      mailingZipSuffix: '',
      party: 'DEM',
      gender: 'F',
      DOB: utc('1975-03-14'),
      L_T: '17',
      electionDistrict: 4,
      countyLegDistrict: '08',
      stateAssmblyDistrict: '137',
      stateSenateDistrict: '56',
      congressionalDistrict: '25',
      CC_WD_Village: 'NE',
      townCode: '080',
      lastUpdate: utc('2025-09-02'),
      originalRegDate: utc('2012-10-09'),
      statevid: 'NY990000000000000011',
    });
    expect(voters[2]).toMatchObject({ CC_WD_Village: 'E', street: '', L_T: '' });
    expect(voters[2]).not.toHaveProperty('houseNum');
    // The third voter has no city, so nothing of theirs is listed.
    expect(dropdowns).toMatchObject({
      city: ['ROCHESTER', 'WEBSTER'],
      electionDistrict: ['4', '12'],
      party: ['BLK', 'DEM'],
    });
    expect(changedValues).toEqual({});
  });

  const rows = fixture('monroe.txt').split('\r\n').filter(Boolean);
  const cells = (row: string) => row.split(',');

  it.each([
    ['too few columns', cells(rows[0]).slice(0, 38).join(','), 'It has 38 columns'],
    ['too many columns', `${rows[0]}${',"N"'.repeat(5)}`, 'It has 55 columns'],
    ['an ID in another format', rows[0].replace('990000001', '12345'), 'Row 1: The voter ID'],
    ['a blank ID', rows[0].replace('990000001', ''), 'Row 1: The voter ID'],
    [
      'no email column, as before 2020',
      cells(rows[0]).filter((_cell, index) => index !== 16).join(','),
      'Row 1: Invalid date format',
    ],
    ['a blank date', rows[0].replace('3/14/1975 0:00:00', ''), 'Row 1: Invalid date'],
    ['a malformed date', rows[0].replace('3/14/1975 0:00:00', '1975-03-14'), 'Row 1: Invalid date'],
    ['a later row of another width', `${rows[0]}\r\n${rows[1]},"N"`, 'Row 2 has 51 columns'],
    [
      'a row of another width after a blank line, which keeps its number',
      `${rows[0]}\r\n\r\n${rows[1]},"N"`,
      'Row 3 has 51 columns',
    ],
    ['no rows', '', 'It has no voters'],
  ])('is refused with %s, before anything is written', async (_name, text, why) => {
    const message = await refusal(text, 'monroe');
    expect(message).toContain('VoterFileRefusedError: The file doesn\'t fit the layout "Monroe');
    expect(message).toContain(why);
    expect(message).toContain('Nothing was imported.');
    expectNoCellIn(message, text);
  });
});

describe("Onondaga's file", () => {
  beforeEach(() => {
    process.env.DATABASE_COUNTY_CODE = '34';
  });

  it('is cleaned, and every changed value is counted', async () => {
    const { voters, dropdowns, changedValues } = await importText(
      fixture('onondaga.csv'),
      'onondaga',
    );

    expect(voters).toHaveLength(5);
    const [city, village, blank, both, camillus] = voters;
    expect(city).toEqual({
      VRCNUM: 'A12345',
      latestRecordEntryYear: 2026,
      latestRecordEntryNumber: 1,
      hasDiscrepancy: false,
      lastName: "O'SAMPLE",
      firstName: 'ALEX',
      middleInitial: 'QUINN',
      suffixName: 'JR',
      houseNum: 123,
      street: 'SAMPLE ST',
      apartment: '',
      halfAddress: 'B',
      resAddrLine2: '',
      resAddrLine3: '',
      city: 'SYRACUSE',
      state: 'NY',
      zipCode: '13202',
      zipSuffix: '1234',
      telephone: '(315) 555-0100',
      email: '',
      mailingAddress1: 'PO BOX 1',
      mailingAddress2: '',
      mailingAddress3: '',
      mailingAddress4: '',
      mailingCity: 'CAMBRIDGE',
      mailingState: 'MA',
      mailingZip: '02139',
      mailingZipSuffix: '0045',
      party: 'DEM',
      gender: 'F',
      DOB: utc('1975-03-14'),
      L_T: '017',
      electionDistrict: 4,
      countyLegDistrict: '09',
      stateAssmblyDistrict: '129',
      stateSenateDistrict: '48',
      congressionalDistrict: '22',
      CC_WD_Village: 'COUNCIL 3',
      townCode: '001',
      lastUpdate: null,
      originalRegDate: utc('2012-10-09'),
      statevid: 'NY990000000000000001',
    });
    expect(village).toMatchObject({
      VRCNUM: '1234567',
      houseNum: 77,
      halfAddress: '1/2',
      apartment: '1-5',
      zipCode: '13212',
      zipSuffix: '',
      party: 'IND',
      L_T: '000',
      electionDistrict: 12,
      countyLegDistrict: '14',
      CC_WD_Village: 'NORTH SYRACUSE',
      townCode: '032',
    });
    expect(blank).toMatchObject({
      VRCNUM: '123',
      DOB: null,
      L_T: '',
      countyLegDistrict: '',
      CC_WD_Village: '',
      townCode: '',
    });
    expect(blank).not.toHaveProperty('electionDistrict');
    expect(both).toMatchObject({
      lastName: 'PLACEHOLDER III',
      halfAddress: '',
      CC_WD_Village: 'COUNCIL 2',
      mailingZip: '13201',
      mailingZipSuffix: '',
    });
    expect(both).not.toHaveProperty('houseNum');
    expect(camillus).toMatchObject({
      houseNum: 45,
      halfAddress: '1/2',
      apartment: '12-14',
      resAddrLine2: 'LOT 3, REAR',
      L_T: '006',
    });

    expect(dropdowns).toMatchObject({
      countyLegDistrict: ['09', '14'],
      townCode: ['001', '030', '032'],
    });
    expect(changedValues).toEqual({
      'House number letters and fractions moved to the half address': 2,
      "House numbers left blank because they aren't a single number": 1,
      'Half addresses that Excel had turned into dates, changed back': 1,
      'Apartments that Excel had turned into dates, changed back': 2,
      'Incomplete ZIP+4 endings left blank': 1,
      'Mailing ZIP codes given back their leading zeros': 1,
      'Mailing ZIP+4 endings given back their leading zeros': 1,
      'Mailing ZIP+4 endings of 0 left blank': 1,
      'Villages left out for voters who also have a city council district': 1,
    });
  });

  it.each([
    ['PR', '601', '00601'],
    ['MA', '213', '213'],
    ['NY', '1320', '1320'],
    ['', '8001', '8001'],
  ])('reads mailing state "%s" and ZIP %s as %s', async (state, zip, saved) => {
    const { voters } = await importText(
      fixture('onondaga.csv').replace('MA,2139', `${state},${zip}`),
      'onondaga',
    );
    expect(voters[0]).toMatchObject({ mailingZip: saved });
  });

  it('saves a fraction that is in both columns once', async () => {
    const { voters } = await importText(
      fixture('onondaga.csv').replace('45 1/2,,', '45 1/2,2-Jan,'),
      'onondaga',
    );
    expect(voters[4]).toMatchObject({ houseNum: 45, halfAddress: '1/2' });
  });

  const leftBlank = {
    electionDistrict: "Election districts left blank because they aren't a number",
    houseNum: "House numbers left blank because they aren't a single number",
  };

  it.each([
    ['District', '4', '4A', 'electionDistrict', 1],
    // Both fields are saved in 32-bit integer columns.
    ['District', '4', '99999999999', 'electionDistrict', 1],
    ['Street Number', '123B', '3000000000', 'houseNum', 2],
    ['Street Number', '123B', '3000000000B', 'houseNum', 2],
  ] as const)(
    'leaves a %s of %s blank when it is %s, and counts it',
    async (column, from, to, field, count) => {
      const lines = fixture('onondaga.csv').split('\r\n');
      const cells = lines[1].split(',');
      const index = lines[0].split(',').indexOf(column);
      expect(cells[index]).toBe(from);
      cells[index] = to;
      lines[1] = cells.join(',');

      const { voters, changedValues } = await importText(lines.join('\r\n'), 'onondaga');
      expect(voters[0]).not.toHaveProperty(field);
      expect(changedValues).toHaveProperty([leftBlank[field]], count);
    },
  );

  it('may start with a byte order mark', async () => {
    const { voters } = await importText(`\uFEFF${fixture('onondaga.csv')}`, 'onondaga');
    expect(voters).toHaveLength(5);
  });

  const text = fixture('onondaga.csv');
  const lines = text.split('\r\n');

  it.each([
    ["Monroe's file", fixture('monroe.txt'), 'It has 50 columns, and that layout has 89'],
    ['no header', lines.slice(1).join('\r\n'), 'Column 1 of its header should be "Voter Id"'],
    [
      'two header columns swapped',
      text.replace('Senate,Assembly', 'Assembly,Senate'),
      'Column 33 of its header should be "Senate"',
    ],
    ['only a header', lines[0], 'It has no voters'],
    ['a malformed date', text.replace('3/14/1975', '14-Mar-75'), 'Row 2: Invalid date'],
    ['an unknown status', text.replace(',,A,INACTIVE', ',,PENDING,INACTIVE'), "Row 3: The voter's status"],
    ['an inactive voter', text.replace(',,A,INACTIVE', ',,I,INACTIVE'), "Row 3: The voter's status"],
    ['a blank registration date', text.replace('10/9/2012', ''), 'Row 2: Invalid date'],
    ["Monroe's kind of ID", text.replace('A12345', '990000001'), 'Row 2: The voter ID'],
  ])('is refused with %s, before anything is written', async (_name, file, why) => {
    const message = await refusal(file, 'onondaga');
    expect(message).toContain(why);
    expect(message).toContain('Nothing was imported.');
    const voterRows = file
      .split('\r\n')
      .filter((line) => !line.startsWith('Voter Id,'));
    expectNoCellIn(message, voterRows.join('\r\n'));
  });

  it("is refused in another county's database, as Monroe's is in this one", async () => {
    expect(await refusal(fixture('monroe.txt'), 'monroe')).toContain(
      "this database holds another county's voters",
    );
    delete process.env.DATABASE_COUNTY_CODE;
    expect(await refusal(text, 'onondaga')).toContain(
      "this database holds another county's voters",
    );
  });
});

describe('defineLayout', () => {
  const noColumns = Object.fromEntries(
    Object.keys(exampleVoterRecord).map((field) => [field, null]),
  ) as Record<VoterField, null>;
  const base = {
    columns: ['ID', 'Ward', 'Ward'],
    hasHeader: false,
    voterId: /./,
    blankDates: [],
    blankWardIsNoDistrict: false,
    status: null,
  } as const;

  it('saves a blank ward as 000 only when blank means no district', () => {
    const ward = (blankWardIsNoDistrict: boolean, value: string) =>
      defineLayout({
        ...base,
        blankWardIsNoDistrict,
        fields: { ...noColumns, VRCNUM: 'ID', L_T: (get) => get('Ward', 2) },
      }).readRow(['1', '9', value], () => undefined).L_T;

    expect(ward(true, ' ')).toBe('000');
    expect(ward(true, '4')).toBe('4');
    expect(ward(false, '')).toBe('');
  });

  it("refuses a repeated column name that doesn't say which", () => {
    expect(() =>
      defineLayout({ ...base, fields: { ...noColumns, L_T: 'Ward' } }),
    ).toThrow('more than one "Ward" column');
  });
});
