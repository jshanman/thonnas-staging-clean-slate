/**
 * Run the BUILT global rulesync pass / global sync in a child process (FEAT-017).
 * Real rulesync cannot be required inside Jest (its ESM dependencies), so tests go through the dist helpers (L-11).
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { spawnSync } from 'child_process';

const CLI_ROOT = path.resolve(__dirname, '../..');
export const DIST_SYNC = path.join(CLI_ROOT, 'dist', 'lib', 'ai-sync', 'global-sync.js');
export const DIST_RUNNER = path.join(CLI_ROOT, 'dist', 'lib', 'ai-sync', 'rulesync-runner.js');

/** Use `describeIfDist` for tests that need a fresh `npm run build`; they are skipped when dist is missing. */
export const describeIfDist: typeof describe = fs.existsSync(DIST_SYNC) ? describe : describe.skip;

// @intent Run a dist helper script with JSON options and parse its single RESULT: line
function runHelper<T>(script: string, options: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): T {
  const child = spawnSync('node', [path.join(CLI_ROOT, 'test', 'scripts', script), JSON.stringify(options)], {
    encoding: 'utf8',
    env: { ...env },
  });
  if (child.status !== 0) {
    throw new Error(`${script} failed (${child.status}): ${child.stderr}`);
  }
  const line = child.stdout.split(/\r?\n/).find((l) => l.startsWith('RESULT:'));
  if (!line) throw new Error(`no RESULT line from ${script}: ${child.stdout} / ${child.stderr}`);
  return JSON.parse(line.slice('RESULT:'.length)) as T;
}

export function runBuiltGlobalRulesync<T = any>(options: Record<string, unknown> = {}): T {
  return runHelper<T>('run-global-rulesync.js', { quiet: true, ...options });
}

export function runBuiltGlobalSync<T = any>(options: Record<string, unknown> = {}): T {
  return runHelper<T>('run-global-sync.js', { quiet: true, ...options });
}

