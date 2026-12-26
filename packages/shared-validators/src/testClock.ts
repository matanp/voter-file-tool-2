function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof (value as PromiseLike<unknown> | null | undefined)?.then ===
    'function'
  );
}

/**
 * Runs `run` with "now" stopped at `now`, then puts the real clock back, also when `run` throws or
 * rejects. Only the date is faked: timeouts and promises work as usual. For Jest tests that aren't
 * already using fake timers, which this would turn off.
 */
export function withClockAt<T>(now: Date | string, run: () => T): T {
  const instant = new Date(now);
  if (isNaN(instant.getTime())) {
    throw new RangeError(`Not an instant: "${String(now)}"`);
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
