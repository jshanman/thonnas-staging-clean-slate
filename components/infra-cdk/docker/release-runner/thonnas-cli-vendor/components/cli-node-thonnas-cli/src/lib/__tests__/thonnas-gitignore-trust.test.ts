import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_THONNAS_GITIGNORE_ENTRIES, ensureDefaultThonnasGitignored } from '../thonnas-gitignore';

// @intent The verify trust file is a per-user decision and must be gitignored by default
describe('thonnas gitignore defaults: trusted-verify', () => {
  it('lists the trust file', () => {
    expect(DEFAULT_THONNAS_GITIGNORE_ENTRIES).toContain('.thonnas/trusted-verify.json');
  });
  it('writes it once and is idempotent', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitignore-trust-'));
    try {
      await ensureDefaultThonnasGitignored(root);
      expect(await ensureDefaultThonnasGitignored(root)).toBe(false);
      const text = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
      expect(text.split('.thonnas/trusted-verify.json').length - 1).toBe(1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

