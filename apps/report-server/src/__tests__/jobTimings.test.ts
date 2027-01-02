import {
  currentJobTimings,
  recordSlices,
  startStage,
  timeStage,
  withJobTimings,
} from '../jobTimings';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('job timings', () => {
  let now = 0;
  beforeEach(() => {
    now = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('times the queue, the job, and each stage added up over its runs', async () => {
    now = 40;
    const timings = await withJobTimings(10, async () => {
      recordSlices(2);
      for (const ms of [100, 50.4]) {
        await timeStage('print', async () => {
          now += ms;
        });
      }
      now += 7;
      return currentJobTimings();
    });
    expect(timings).toEqual({
      queueMs: 30,
      totalMs: 157,
      slices: 2,
      stages: { print: { ms: 150, count: 2 } },
    });
  });

  it('leaves out a stage that threw, and keeps the ones before it', async () => {
    const timings = await withJobTimings(0, async () => {
      await timeStage('database', () => {
        now += 5;
      });
      await expect(
        timeStage('build', () => {
          throw new Error('Jane Example');
        })
      ).rejects.toThrow('Jane Example');
      return currentJobTimings();
    });
    expect(timings?.stages).toEqual({ database: { ms: 5, count: 1 } });
  });

  it('keeps two jobs that run at once apart', async () => {
    jest.restoreAllMocks();
    const job = (stage: 'database' | 'upload') =>
      withJobTimings(performance.now(), async () => {
        await timeStage(stage, () => wait(20));
        return Object.keys(currentJobTimings()?.stages ?? {});
      });
    expect(await Promise.all([job('database'), job('upload')])).toEqual([
      ['database'],
      ['upload'],
    ]);
  });

  it('does nothing outside a job', async () => {
    startStage('build')();
    recordSlices(1);
    expect(await timeStage('print', () => 'result')).toBe('result');
    expect(currentJobTimings()).toBeUndefined();
  });
});
