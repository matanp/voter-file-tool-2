import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readBuildCommit } from '../version';

const SHA = '0123456789abcdef0123456789abcdef01234567';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'report-server-version-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('readBuildCommit', () => {
  it('reads the commit the build recorded', () => {
    writeFileSync(path.join(dir, 'commit'), `${SHA}\n`);
    expect(readBuildCommit(dir)).toBe(SHA);
  });

  it('is null when the build recorded none', () => {
    expect(readBuildCommit(dir)).toBeNull();
  });

  it.each(['', 'HEAD', SHA.slice(0, 12)])('is null when the file holds %j', (content) => {
    writeFileSync(path.join(dir, 'commit'), content);
    expect(readBuildCommit(dir)).toBeNull();
  });
});

it('version keeps the commit beside the running code, even after a later build', async () => {
  const running = path.join(dir, 'version.ts');
  copyFileSync(path.join(__dirname, '../version.ts'), running);
  writeFileSync(path.join(dir, 'commit'), SHA);
  const { version } = (await import(running)) as typeof import('../version');
  expect(version.commit).toBe(SHA);
  writeFileSync(path.join(dir, 'commit'), 'f'.repeat(40));
  expect(version.commit).toBe(SHA);
});
