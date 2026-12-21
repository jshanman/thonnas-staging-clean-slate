/**
 * Small file helpers for the local deployment state under `<root>/.thonnas/deployments/` (FEAT-010 phase 2): the ledger, the outbox and the
 * beacon secrets. Reads never throw (a missing or damaged file is an empty state) and writes are atomic (temp file, then rename).
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';

export function deploymentsDir(root: string): string {
  return path.join(root, '.thonnas', 'deployments');
}

// @intent Read a JSON state file; missing, unreadable or malformed means "no state" and never a crash
export function readStateFile<T>(file: string, isValid: (value: unknown) => value is T): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isValid(value)) return value;
    Logger.verbose(`Ignoring malformed deployment state file ${file}`);
    return null;
  } catch (error: unknown) {
    // the error text is not logged: a parse error can quote the file, and the file may hold a secret
    Logger.verbose(`Could not read deployment state file ${path.basename(file)} (${(error as Error).name})`);
    return null;
  }
}

// @intent Write a state file so a crash never leaves half a file; `mode` keeps secrets private where the OS supports it
export function writeStateFile(file: string, value: unknown, mode?: number): void {
  const dir = path.dirname(file);
  fs.ensureDirSync(dir);
  // the folder holds a beacon secret: it ignores itself, whatever the project's own .gitignore says
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, mode === undefined ? undefined : { mode });
    // Windows can refuse to replace a file another process (or a scanner) has open for a moment
    for (let attempt = 0; ; attempt += 1) {
      try {
        fs.renameSync(temp, file);
        return;
      } catch (error: unknown) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
        const until = Date.now() + 25 * (attempt + 1);
        while (Date.now() < until) {
          /* short synchronous wait: a state file write is never on a hot path */
        }
      }
    }
  } finally {
    fs.removeSync(temp);
  }
}

