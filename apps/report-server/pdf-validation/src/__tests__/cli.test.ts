import { cleanup } from '../cleanup';
import { verify } from '../verify';

jest.mock('../verify', () => ({ verify: jest.fn() }));
jest.mock('../cleanup', () => ({ cleanup: jest.fn() }));

it.each(['verify', 'cleanup'])('%s refuses a run ID that could reach outside its run', async (command) => {
  const argv = process.argv;
  process.argv = ['node', 'cli.js', command, '--run-id', '../other'];
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const code = await new Promise((resolve) => {
      jest.spyOn(process, 'exit').mockImplementation(((c: number) => resolve(c)) as never);
      jest.isolateModules(() => void jest.requireActual('../cli'));
    });
    expect(code).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Invalid run ID "../other"'));
    expect(verify).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  } finally {
    process.argv = argv;
    jest.restoreAllMocks();
  }
});
