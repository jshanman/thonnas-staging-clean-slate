import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { postProcessCursorOutput } from '../rulesync-post-process';

describe('rulesync Cursor post-process', () => {
  let projectRoot: string;
  let sourceRulesDir: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-cursor-post-'));
    sourceRulesDir = path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test', '.rulesync', 'rules');
    await fs.ensureDir(sourceRulesDir);
    await fs.ensureDir(path.join(projectRoot, '.cursor', 'rules'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('propagates globs, adds alwaysApply, and consolidates alwaysApply rules', async () => {
    await fs.writeFile(path.join(sourceRulesDir, 'with-globs.md'), [
      '---',
      'priority: 25',
      'globs:',
      '  - "src/**/*.ts"',
      '---',
      '# Glob rule',
      '',
    ].join('\n'));
    await fs.writeFile(path.join(sourceRulesDir, 'always.md'), [
      '---',
      'priority: 75',
      '---',
      '# Always rule',
      '',
    ].join('\n'));

    await fs.writeFile(path.join(projectRoot, '.cursor', 'rules', 'with-globs.mdc'), [
      '---',
      'description: Glob rule',
      '---',
      '# Glob rule',
      '',
    ].join('\n'));
    await fs.writeFile(path.join(projectRoot, '.cursor', 'rules', 'always.mdc'), [
      '---',
      'description: Always rule',
      '---',
      '# Always rule',
      '',
    ].join('\n'));

    const result = await postProcessCursorOutput(projectRoot, sourceRulesDir);

    expect(result.globsProcessed).toBe(1);
    expect(result.alwaysApplyAdded).toBe(1);
    expect(result.rulesConsolidated).toBe(1);
    await expect(fs.readFile(path.join(projectRoot, '.cursor', 'rules', 'with-globs.mdc'), 'utf8'))
      .resolves.toContain('globs: src/**/*.ts');
    await expect(fs.readFile(path.join(projectRoot, '.cursor', 'rules', 'always.mdc'), 'utf8'))
      .resolves.toContain('alwaysApply: true');
    await expect(fs.pathExists(path.join(projectRoot, '.cursorrules'))).resolves.toBe(false);
    await expect(fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8'))
      .resolves.toContain('Rule: always (priority: 75)');
    await expect(fs.readFile(path.join(projectRoot, 'CLAUDE.md'), 'utf8'))
      .resolves.toContain('Read and follow `AGENTS.md`');
  });

  it('writes an AGENTS.md with no timestamp, byte-identical on a second run, so git sees no change', async () => {
    await fs.writeFile(path.join(sourceRulesDir, 'always.md'), ['---', 'priority: 75', '---', '# Always rule', ''].join('\n'));
    await fs.writeFile(path.join(projectRoot, '.cursor', 'rules', 'always.mdc'), ['---', 'description: Always rule', '---', '# Always rule', ''].join('\n'));

    await postProcessCursorOutput(projectRoot, sourceRulesDir);
    const first = await fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await postProcessCursorOutput(projectRoot, sourceRulesDir);
    const second = await fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8');

    expect(second).toBe(first);
    expect(first).not.toMatch(/Generated:|\d{4}-\d{2}-\d{2}T\d{2}:/);
  });

  it('does not overwrite user-authored CLAUDE.md', async () => {
    await fs.writeFile(path.join(projectRoot, 'CLAUDE.md'), '# Custom Claude instructions\n');
    await fs.writeFile(path.join(sourceRulesDir, 'always.md'), [
      '---',
      'priority: 50',
      '---',
      '# Always rule',
      '',
    ].join('\n'));
    await fs.writeFile(path.join(projectRoot, '.cursor', 'rules', 'always.mdc'), [
      '---',
      'alwaysApply: true',
      '---',
      '# Always rule',
      '',
    ].join('\n'));

    await postProcessCursorOutput(projectRoot, sourceRulesDir);

    await expect(fs.readFile(path.join(projectRoot, 'CLAUDE.md'), 'utf8'))
      .resolves.toBe('# Custom Claude instructions\n');
  });
});

