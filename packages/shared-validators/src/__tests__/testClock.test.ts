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

  it.each(['nope', '2026-01-16T04:30:00', '2026-01-16', 'Jan 16, 2026 04:30'])(
    'refuses %p, which is not an instant with a zone',
    (value) => {
      expect(() => withClockAt(value, now)).toThrow(RangeError);
      expectRealClock();
    },
  );

  it('reads an offset', () => {
    expect(withClockAt('2026-01-15T23:30:00-05:00', now)).toBe(FIXED);
  });

  it('refuses a nested call, and restores the clock', () => {
    expect(() =>
      withClockAt(FIXED, () => withClockAt('2026-02-02T00:00:00Z', now)),
    ).toThrow('already faked');
    expectRealClock();
  });

  it('refuses an overlapping call, and holds now for the first', async () => {
    const first = withClockAt(FIXED, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return now();
    });
    expect(() => withClockAt('2026-02-02T00:00:00Z', now)).toThrow(
      'already faked',
    );
    expect(await first).toBe(FIXED);
    expectRealClock();
  });

  it('leaves fake timers the test already uses alone', () => {
    jest.useFakeTimers({ now: new Date(FIXED) });
    try {
      expect(() => withClockAt('2026-02-02T00:00:00Z', now)).toThrow(
        'already faked',
      );
      expect(now()).toBe(FIXED);
    } finally {
      jest.useRealTimers();
    }
  });
});
