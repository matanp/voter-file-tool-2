import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The commit build.sh recorded beside the compiled server. Null when there is none, as under
 * ts-node or in a build made outside a git checkout.
 */
export function readBuildCommit(buildDir: string): string | null {
  try {
    const commit = readFileSync(path.join(buildDir, 'commit'), 'utf8').trim();
    return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

/** Read once at startup: a later build replaces the file while this process still runs the old code. */
export const version = {
  commit: readBuildCommit(__dirname),
  startedAt: new Date().toISOString(),
};
