import {
  formatCityStateZip,
  formatHalfAddress,
  formatVoterAddress,
  formatVoterName,
  formatVoterNameLastFirst,
  formatVoterStreetAddress,
} from '../voterFormat';

const VOTER = {
  firstName: 'ALEX',
  middleInitial: 'Q',
  lastName: 'SAMPLE',
  suffixName: 'JR',
  houseNum: 123,
  halfAddress: '0',
  street: 'TEST ST',
  apartment: null,
  resAddrLine2: null,
  resAddrLine3: null,
  city: 'ROCHESTER',
  state: 'NY',
  zipCode: '14604',
  zipSuffix: null,
};

describe('formatVoterName', () => {
  it('includes the middle initial and suffix', () => {
    expect(formatVoterName(VOTER)).toBe('ALEX Q SAMPLE JR');
  });

  it.each([null, undefined, '', '  '])(
    'leaves no gap for a missing middle name (%p)',
    (middleInitial) => {
      expect(formatVoterName({ ...VOTER, middleInitial })).toBe(
        'ALEX SAMPLE JR'
      );
    }
  );

  it('never prints null for a missing first or last name', () => {
    expect(formatVoterName({ ...VOTER, firstName: null })).toBe('Q SAMPLE JR');
    expect(formatVoterName({ ...VOTER, lastName: null })).toBe('ALEX Q JR');
  });

  it('is blank when every part is blank', () => {
    expect(
      formatVoterName({
        firstName: null,
        middleInitial: ' ',
        lastName: '',
        suffixName: undefined,
      })
    ).toBe('');
  });
});

describe('formatVoterNameLastFirst', () => {
  it('puts the suffix last', () => {
    expect(formatVoterNameLastFirst(VOTER)).toBe('SAMPLE, ALEX Q JR');
  });

  it('drops a missing middle initial, and the period after one', () => {
    expect(formatVoterNameLastFirst({ ...VOTER, middleInitial: null })).toBe(
      'SAMPLE, ALEX JR'
    );
    expect(formatVoterNameLastFirst({ ...VOTER, middleInitial: 'Q.' })).toBe(
      'SAMPLE, ALEX Q JR'
    );
  });

  it('drops the comma when either side is empty', () => {
    const blank = {
      firstName: null,
      middleInitial: null,
      lastName: null,
      suffixName: null,
    };
    expect(formatVoterNameLastFirst({ ...blank, lastName: 'SAMPLE' })).toBe(
      'SAMPLE'
    );
    expect(
      formatVoterNameLastFirst({ ...blank, firstName: 'ALEX', lastName: ' ' })
    ).toBe('ALEX');
  });
});

describe('formatHalfAddress', () => {
  it.each([
    ['-1', '1/2'],
    ['0', ''],
    ['', ''],
    [' ', ''],
    [null, ''],
    [undefined, ''],
    ['1/2', '1/2'],
  ])('formats %p as %p', (stored, shown) => {
    expect(formatHalfAddress(stored)).toBe(shown);
  });
});

describe('formatVoterStreetAddress', () => {
  it('puts the half between the house number and the street', () => {
    expect(
      formatVoterStreetAddress({ ...VOTER, halfAddress: '-1', apartment: '4' })
    ).toBe('123 1/2 TEST ST APT 4');
  });

  it.each([null, undefined, 0])(
    'prints the street alone for a missing house number (%p)',
    (houseNum) => {
      expect(formatVoterStreetAddress({ ...VOTER, houseNum })).toBe('TEST ST');
    }
  );

  it('prints the rest when the street is missing', () => {
    expect(formatVoterStreetAddress({ ...VOTER, street: null })).toBe('123');
    expect(
      formatVoterStreetAddress({
        houseNum: null,
        halfAddress: null,
        street: null,
        apartment: null,
      })
    ).toBe('');
  });

  it.each([
    ['27', 'APT 27'],
    ['FRONT', 'APT FRONT'],
    ['APT 27', 'APT 27'],
    ['LOT 5', 'LOT 5'],
    ['UNIT3', 'UNIT3'],
    ['# 32', '# 32'],
  ])('labels the apartment %p once', (apartment, shown) => {
    expect(formatVoterStreetAddress({ ...VOTER, apartment })).toBe(
      `123 TEST ST ${shown}`
    );
  });

  it('collapses repeated spaces', () => {
    expect(formatVoterStreetAddress({ ...VOTER, street: ' N  TEST ST ' })).toBe(
      '123 N TEST ST'
    );
  });
});

describe('formatVoterAddress', () => {
  it('formats every part', () => {
    expect(
      formatVoterAddress({
        ...VOTER,
        halfAddress: '-1',
        apartment: '4',
        resAddrLine2: 'BLDG 2',
        resAddrLine3: 'FL 3',
        zipSuffix: '1234',
      })
    ).toBe('123 1/2 TEST ST APT 4 BLDG 2 FL 3, ROCHESTER, NY 14604-1234');
  });

  it('starts at the city when there is no street address', () => {
    expect(formatVoterAddress({ ...VOTER, houseNum: null, street: null })).toBe(
      'ROCHESTER, NY 14604'
    );
  });
});

describe('formatCityStateZip', () => {
  it('ignores a ZIP suffix without a ZIP', () => {
    expect(
      formatCityStateZip({
        city: 'ROCHESTER',
        state: 'NY',
        zip: null,
        zipSuffix: '1234',
      })
    ).toBe('ROCHESTER, NY');
  });
});
