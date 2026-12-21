/**
 * Snapshot of the real-home directories a global sync could write (FEAT-017).
 * Never the whole of ~/.claude or ~/.claude.json: running AI sessions rewrite those constantly (L-5).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

const TOOL_DIRS = ['rules', 'commands', 'skills', 'agents'];

// @intent Snapshot ~/.thonnas and the rules/commands/skills/agents directories of ~/.claude and ~/.cursor
export async function realHomeSnapshot(): Promise<string> {
  const home = os.homedir();
  const roots = [
    path.join(home, '.thonnas', 'libs'), // not logs, caches or locks that other sessions write
    path.join(home, '.thonnas', 'backups'),
    ...['.claude', '.cursor'].flatMap((tool) => TOOL_DIRS.map((dir) => path.join(home, tool, dir))),
  ];
  const rows: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = await fs.lstat(full).catch(() => null);
      rows.push(`${full}:${stat?.size ?? 0}:${stat?.mtimeMs ?? 0}`);
      if (entry.isDirectory()) await walk(full);
    }
  };
  for (const root of roots) {
    if (await fs.pathExists(root)) {
      rows.push(`dir:${root}`);
      await walk(root);
    }
  }
  return rows.sort().join('\n');
}

// @intent Every file under a directory (absolute, sorted), skipping top-level names
export async function filesUnder(dir: string, skipTopLevel: string[] = []): Promise<string[]> {
  const out: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (skipTopLevel.includes(path.relative(dir, full).split(path.sep)[0])) continue;
      if (entry.isDirectory()) await walk(full);
      else out.push(full);
    }
  };
  await walk(dir);
  return out.sort();
}

