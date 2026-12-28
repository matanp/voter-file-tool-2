import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readBuildCommit } from '../version';

const SHA = '0123456789abcdef0123456789abcdef01234567';

describe('readBuildCommit', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'report-server-version-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
