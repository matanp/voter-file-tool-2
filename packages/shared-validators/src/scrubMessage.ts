const MAX_MESSAGE_LENGTH = 200;
// The replacements below slow down sharply on long text without spaces.
const MAX_SCANNED_LENGTH = 1000;

/**
 * The part of an error message that is safe to send: its first line, up to the first quoted
 * value, without URLs, email addresses or long numbers. A Prisma message becomes the name of the
 * call that failed, since the rest of it prints the query.
 */
export function scrubMessage(message: string): string {
  const prismaCall = /Invalid\s+`([\w$.]+)\(\)`\s+invocation/.exec(message);
  if (prismaCall) {
    // The one Prisma failure worth naming here: it arrives without an error code.
    const reason = message.includes("Can't reach database server")
      ? ": can't reach the database server"
      : '';
    return `Invalid ${prismaCall[1]}() invocation${reason}`;
  }

  const firstLine = message.trim().split(/[\r\n]/, 1)[0] ?? '';
  // An apostrophe inside a word ("can't") doesn't open a quote. No lookbehind: this runs in the
  // browser too, and Safari before 16.4 can't load a script that contains one.
  const beforeQuote =
    firstLine.slice(0, MAX_SCANNED_LENGTH).split(/["“”‘`]|(?:^|\W)'/, 1)[0] ?? '';
  const safe = beforeQuote
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\S+@\S+/g, '[email]')
    // Voter ids, phone numbers and dates.
    .replace(/\d[\d\-/.() ]{3,}\d/g, '[number]')
    .slice(0, MAX_MESSAGE_LENGTH)
    .trim();
  return safe || '(message withheld)';
}
