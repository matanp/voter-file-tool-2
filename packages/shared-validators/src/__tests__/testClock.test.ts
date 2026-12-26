import { readFile } from 'node:fs/promises';
import { withClockAt } from '../testClock';

const FIXED = '2026-01-16T04:30:00.000Z';
const now = () => new Date().toISOString();

const expectRealClock = () => expect(now()).not.toBe(FIXED);

describe('withClockAt', () => {
  it('fixes now while the callback runs, and returns its result', () => {
    expect(withClockAt(FIXED, now)).toBe(FIXED);
    expect(withClockAt(new Date(FIXED), () => Date.now())).toBe(
      Date.parse(FIXED),
    );
    expectRealClock();
  });

  it('holds now through async work, with timeouts still firing', async () => {
    const seen = await withClockAt(FIXED, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return now();
    });
    expect(seen).toBe(FIXED);
    expectRealClock();
  });

  it.each([
    [
      "a lazy promise of its own kind, as Prisma's are",
      () => ({
        then: (resolve: (seen: string) => void) => {
          setTimeout(() => resolve(now()), 5);
        },
      }),
    ],
    ['a promise Node made itself', () => readFile(__filename).then(now)],
  ])('holds now for %s', async (_kind, run) => {
    expect(await withClockAt<unknown>(FIXED, run)).toBe(FIXED);
    expectRealClock();
  });

  it('restores the clock when the callback throws or rejects', async () => {
    expect(() =>
      withClockAt(FIXED, () => {
        throw new Error('sync');
      }),
    ).toThrow('sync');
    expectRealClock();

    await expect(
      withClockAt(FIXED, () => Promise.reject(new Error('async'))),
    ).rejects.toThrow('async');
    expectRealClock();
  });

  it('refuses a date it cannot read', () => {
    expect(() => withClockAt('nope', now)).toThrow('Not an instant: "nope"');
  });
});
