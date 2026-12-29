import { scrubMessage } from '../scrubMessage';

describe('scrubMessage', () => {
  it.each([
    [
      '\nInvalid `prisma.voterRecord.findMany()` invocation:\n\n{\n  where: {\n    lastName: "Voterly"\n  }\n}\n\nUnknown argument',
      'Invalid prisma.voterRecord.findMany() invocation',
    ],
    [
      'Failed to fetch voter records: \nInvalid `prisma_1.prisma.voterRecord.count()` invocation in\n/opt/x.js:1:2',
      'Invalid prisma_1.prisma.voterRecord.count() invocation',
    ],
    ['Raw query failed. Message: `invalid input: "Voterly"`', 'Raw query failed. Message:'],
    [`Unexpected token 'V', "Voterly, J"... is not valid JSON`, 'Unexpected token'],
    ['value is "O"Voterly" Jane', 'value is'],
    ['no such voter\nJane Voterly', 'no such voter'],
    ['bounced: jane@voterly.example now', 'bounced: [email] now'],
    ['GET https://r2.example/Voterly.pdf?sig=abc failed', 'GET [url] failed'],
    ['voter 12345678 born 01/02/1950', 'voter [number] born [number]'],
    ["Can't reach database server", "Can't reach database server"],
    ['Report callback refused with HTTP 401', 'Report callback refused with HTTP 401'],
    [`no voter ('Voterly')`, 'no voter'],
    [`'Voterly' isn't a town`, '(message withheld)'],
    ['"Voterly"', '(message withheld)'],
    ['', '(message withheld)'],
  ])('%j becomes %j', (message, expected) => {
    expect(scrubMessage(message)).toBe(expected);
  });

  it('cuts a very long message', () => {
    expect(scrubMessage('x'.repeat(100_000))).toBe('x'.repeat(200));
  });
});
