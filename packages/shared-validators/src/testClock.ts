/** Without one, the machine's own zone would decide which instant a string means. */
const NAMES_ITS_ZONE = /T.*(Z|[+-]\d{2}:\d{2})$/;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof (value as PromiseLike<unknown> | null | undefined)?.then ===
    'function'
  );
}

/**
 * Runs `run` with "now" stopped at `now`, then puts the real clock back, also when `run` throws or
 * rejects. Only the date is faked: timeouts and promises work as usual. A string must name its zone,
 * as `2026-01-16T04:30:00Z` does. Throws if the date is already faked, because calls that nest or
 * overlap would undo each other.
 */
export function withClockAt<T>(now: Date | string, run: () => T): T {
  const instant = new Date(now);
  if (
    isNaN(instant.getTime()) ||
    (typeof now === 'string' && !NAMES_ITS_ZONE.test(now))
  ) {
    throw new RangeError(
      `Not an instant with a zone, such as 2026-01-16T04:30:00Z: "${String(now)}"`,
    );
  }
  if ((Date as { isFake?: boolean }).isFake) {
    throw new Error('withClockAt: the date is already faked');
  }
  jest.useFakeTimers({
    now: instant,
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  let result: T;
  try {
    result = run();
  } catch (error) {
    jest.useRealTimers();
    throw error;
  }
  // Not instanceof Promise: Prisma's promises, and those Node makes outside Jest's sandbox, fail it.
  if (isThenable(result)) {
    return Promise.resolve(result).finally(() => jest.useRealTimers()) as T;
  }
  jest.useRealTimers();
  return result;
}
