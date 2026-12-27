import { searchQueryFieldSchema } from '../../schemas/report';

describe('searchQueryFieldSchema - DateRange', () => {
  it('validates date field with range', () => {
    const validField = {
      field: 'DOB',
      range: {
        startDate: '2023-01-01T00:00:00.000Z',
        endDate: '2023-12-31T23:59:59.999Z',
      },
    };

    const result = searchQueryFieldSchema.parse(validField);

    expect(result).toEqual(validField);
  });

  it('validates date field with range and null dates', () => {
    const validField = {
      field: 'DOB',
      range: {
        startDate: '2023-01-01T00:00:00.000Z',
        endDate: null,
      },
    };

    const result = searchQueryFieldSchema.parse(validField);

    expect(result).toEqual(validField);
  });

  it('validates date field with both values and range (range schema matches first, strips values)', () => {
    const fieldWithBoth = {
      field: 'DOB',
      values: ['2023-01-01T00:00:00.000Z'],
      range: {
        startDate: '2023-01-01T00:00:00.000Z',
        endDate: '2023-12-31T23:59:59.999Z',
      },
    };

    const result = searchQueryFieldSchema.parse(fieldWithBoth);

    expect(result).toEqual({
      field: 'DOB',
      range: {
        startDate: '2023-01-01T00:00:00.000Z',
        endDate: '2023-12-31T23:59:59.999Z',
      },
    });
  });

  it.each(['1850-01-01', '2023-06-15', '2023-06-15T00:00:00.000Z'])(
    'accepts %s, as a value and at either end of a range',
    (day) => {
      for (const field of [
        { field: 'DOB', values: [day] },
        { field: 'DOB', range: { startDate: day, endDate: null } },
        { field: 'DOB', range: { startDate: null, endDate: day } },
      ]) {
        expect(searchQueryFieldSchema.parse(field)).toEqual(field);
      }
    },
  );

  it('limits the year of a plain day only: "extend after" sends a far-off datetime', () => {
    const accepts = (day: string) =>
      searchQueryFieldSchema.safeParse({ field: 'DOB', values: [day] }).success;
    expect(accepts('2101-01-01')).toBe(false);
    expect(accepts('1799-12-31')).toBe(false);
    expect(accepts('2126-12-25T17:00:00.000Z')).toBe(true);
  });

  it('refuses a day that does not exist, in either format', () => {
    for (const day of ['2023-02-31', '2023-02-31T00:00:00.000Z']) {
      expect(
        searchQueryFieldSchema.safeParse({ field: 'DOB', values: [day] })
          .success,
      ).toBe(false);
    }
  });

  it('rejects date field with neither values nor range', () => {
    const invalidField = {
      field: 'DOB',
    };

    expect(() => searchQueryFieldSchema.parse(invalidField)).toThrow();
  });

  it('accepts date field with null dates in range (schema allows nullable)', () => {
    const validField = {
      field: 'DOB',
      range: {
        startDate: null,
        endDate: null,
      },
    };

    const result = searchQueryFieldSchema.parse(validField);
    expect('range' in result).toBe(true);
    if ('range' in result) {
      expect(result.range).toEqual({ startDate: null, endDate: null });
    }
  });

  it('rejects date field with invalid datetime strings', () => {
    const invalidField = {
      field: 'DOB',
      range: {
        startDate: 'invalid-date',
        endDate: '2023-12-31T23:59:59.999Z',
      },
    };

    expect(() => searchQueryFieldSchema.parse(invalidField)).toThrow();
  });

  it('validates all date fields with range', () => {
    const dateFields = ['DOB', 'lastUpdate', 'originalRegDate'];

    dateFields.forEach((field) => {
      const validField = {
        field,
        range: {
          startDate: '2023-01-01T00:00:00.000Z',
          endDate: '2023-12-31T23:59:59.999Z',
        },
      };

      const result = searchQueryFieldSchema.parse(validField);
      expect(result.field).toBe(field);
    });
  });

  it('validates range with only startDate', () => {
    const validField = {
      field: 'DOB',
      range: {
        startDate: '2023-01-01T00:00:00.000Z',
        endDate: null,
      },
    };

    const result = searchQueryFieldSchema.parse(validField);
    expect('range' in result).toBe(true);
    if ('range' in result) {
      expect(result.range.startDate).toBe('2023-01-01T00:00:00.000Z');
      expect(result.range.endDate).toBeNull();
    }
  });

  it('validates range with only endDate', () => {
    const validField = {
      field: 'DOB',
      range: {
        startDate: null,
        endDate: '2023-12-31T23:59:59.999Z',
      },
    };

    const result = searchQueryFieldSchema.parse(validField);
    expect('range' in result).toBe(true);
    if ('range' in result) {
      expect(result.range.startDate).toBeNull();
      expect(result.range.endDate).toBe('2023-12-31T23:59:59.999Z');
    }
  });

  it('rejects computed boolean field with value: false', () => {
    const invalidField = {
      field: 'hasEmail',
      value: false,
    };
    expect(() => searchQueryFieldSchema.parse(invalidField)).toThrow();
  });

  it('accepts computed boolean field with value: true', () => {
    const validField = {
      field: 'hasEmail',
      value: true,
    };
    const result = searchQueryFieldSchema.parse(validField);
    expect(result).toEqual(validField);
  });

  it('accepts computed boolean field with value: null', () => {
    const validField = {
      field: 'hasEmail',
      value: null,
    };
    const result = searchQueryFieldSchema.parse(validField);
    expect(result).toEqual(validField);
  });
});
