import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import { assembleRulesContext } from '../rules-context';

describe('assembleRulesContext', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-rules-ctx-'));
  });
  afterEach(() => fs.removeSync(root));

  it('cursor → existing .cursor/rules + .cursorrules', async () => {
    await fs.ensureDir(path.join(root, '.cursor', 'rules'));
    await fs.writeFile(path.join(root, '.cursorrules'), 'legacy');
    const ctx = await assembleRulesContext(root, 'cursor');
    expect(ctx.rulesFormat).toBe('cursor');
    expect(ctx.rulesPaths).toEqual([
      path.join(root, '.cursor', 'rules'),
      path.join(root, '.cursorrules'),
    ]);
  });

  it('agentsmd → AGENTS.md when present', async () => {
    await fs.writeFile(path.join(root, 'AGENTS.md'), '# rules');
    const ctx = await assembleRulesContext(root, 'agentsmd');
    expect(ctx.rulesPaths).toEqual([path.join(root, 'AGENTS.md')]);
  });

  it('claudemd → CLAUDE.md (falls back to AGENTS.md)', async () => {
    await fs.writeFile(path.join(root, 'AGENTS.md'), '# rules');
    const ctx = await assembleRulesContext(root, 'claudemd');
    expect(ctx.rulesPaths).toEqual([path.join(root, 'AGENTS.md')]);
  });

  it('prompt-prefix → reads AGENTS.md into rulesText', async () => {
    await fs.writeFile(path.join(root, 'AGENTS.md'), '# project rules\nbe nice');
    const ctx = await assembleRulesContext(root, 'prompt-prefix');
    expect(ctx.rulesText).toContain('be nice');
    expect(ctx.rulesPaths).toEqual([path.join(root, 'AGENTS.md')]);
  });

  it('returns empty rulesPaths when no artifacts exist', async () => {
    const ctx = await assembleRulesContext(root, 'agentsmd');
    expect(ctx.rulesPaths).toEqual([]);
  });

  it('prompt-prefix with no files → empty text + paths', async () => {
    const ctx = await assembleRulesContext(root, 'prompt-prefix');
    expect(ctx.rulesText).toBe('');
    expect(ctx.rulesPaths).toEqual([]);
  });
});

