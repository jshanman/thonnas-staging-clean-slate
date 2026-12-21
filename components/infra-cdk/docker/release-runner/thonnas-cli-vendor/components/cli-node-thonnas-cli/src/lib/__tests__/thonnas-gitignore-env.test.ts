import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_THONNAS_GITIGNORE_ENTRIES, ensureDefaultThonnasGitignored } from '../thonnas-gitignore';

// @intent Every env the OS keychain serves must have its generated .env.<env> ignored by default (a leaked SECRET__ line is the risk)
describe('thonnas gitignore defaults: generated env files', () => {
  it('lists each local env file and keeps the example/template carve-outs after them', () => {
    const entries = DEFAULT_THONNAS_GITIGNORE_ENTRIES;
    for (const e of ['**/.env.development', '**/.env.dev', '**/.env.local']) expect(entries).toContain(e);
    expect(entries.indexOf('**/.env.local')).toBeLessThan(entries.indexOf('!**/.env.example'));
  });

  it('git really ignores .env.local and .env.development but not .env.example', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitignore-env-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: root });
      await ensureDefaultThonnasGitignored(root);
      const ignored = (rel: string): boolean => {
        try {
          execFileSync('git', ['check-ignore', '-q', rel], { cwd: root });
          return true;
        } catch {
          return false;
        }
      };
      expect(ignored('components/api/.env.local')).toBe(true);
      expect(ignored('components/api/.env.development')).toBe(true);
      expect(ignored('components/api/.env.example')).toBe(false);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

