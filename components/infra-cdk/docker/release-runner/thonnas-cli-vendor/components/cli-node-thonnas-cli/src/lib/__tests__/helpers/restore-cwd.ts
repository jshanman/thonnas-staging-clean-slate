import * as fs from 'fs';
import * as os from 'os';

// @intent Leave cwd on a live directory before tests delete their temp trees
export function restoreProcessCwd(target?: string): void {
  const candidates = [target, os.tmpdir()].filter((dir): dir is string => Boolean(dir));
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) {
        process.chdir(dir);
        return;
      }
    } catch {
      // directory vanished; try the next candidate
    }
  }
}

