/**
 * Aggregator global scope (FEAT-017 Phase 2): libs only, root rules demoted, no project sources.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { aggregateRulesyncSources, demoteRootRule } from '../rulesync-aggregator';

async function write(file: string, content: string): Promise<void> {
  await fs.outputFile(file, content);
}

async function addLib(globalRoot: string, key: string, files: Record<string, string> = {}): Promise<string> {
  const lib = path.join(globalRoot, '.thonnas', 'libs', key);
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), {
    name: `@thonnas/${key}`,
    version: '1.0.0',
    thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
  });
  for (const [rel, content] of Object.entries(files)) {
    await write(path.join(lib, rel), content);
  }
  return lib;
}

describe('aggregator global scope', () => {
  let tmp: string;
  let globalRoot: string;
  let projectRoot: string;
  let savedGlobalHome: string | undefined;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-agg-global-'));
    globalRoot = path.join(tmp, 'home');
    projectRoot = path.join(tmp, 'project');
    await fs.ensureDir(globalRoot);
    await fs.ensureDir(projectRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
  });

  afterEach(async () => {
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  it('aggregates only global libs, ignoring options.projectRoot and project sources', async () => {
    await addLib(globalRoot, 'sdk', {
      '.rulesync/rules/style.md': '---\ndescription: Style\n---\n\n# Style\n',
      '.rulesync/commands/plan.md': 'global plan',
    });
    // a project with its own lib, component and project rules that must NOT be picked up
    await fs.outputJson(path.join(projectRoot, 'components', 'api', 'thonnas-package.json'), {
      name: '@thonnas/api', version: '1.0.0', thonnas: { package_type: 'component', component_type: 'api' },
    });
    await write(path.join(projectRoot, 'components', 'api', '.rulesync', 'rules', 'api-rule.md'), '# api');
    await write(path.join(projectRoot, '.rulesync', 'rules', 'project-rule.md'), '# project');

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    expect(result.scope).toBe('global');
    expect(result.sources.map((s) => `${s.kind}:${s.name}`)).toEqual(['lib:sdk']);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'sdk--style.md'))).toBe(true);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--api-rule.md'))).toBe(false);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'project-rule.md'))).toBe(false);
    expect(await fs.readFile(path.join(result.rulesyncRoot, 'commands', 'plan.md'), 'utf8')).toBe('global plan');
  });

  it('stages under <globalRoot>/.thonnas/tmp by default', async () => {
    await addLib(globalRoot, 'sdk', { '.rulesync/rules/a.md': '# a' });
    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });
    expect(result.tempRoot.startsWith(path.join(path.resolve(globalRoot), '.thonnas', 'tmp'))).toBe(true);
  });

  it('skips libs listed in excludeLibKeys and reports them (project copy wins)', async () => {
    await addLib(globalRoot, 'keep', { '.rulesync/rules/a.md': '# a' });
    await addLib(globalRoot, 'dup', { '.rulesync/rules/b.md': '# b' });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', excludeLibKeys: ['dup'], quiet: true });

    expect(result.sources.map((s) => s.name)).toEqual(['keep']);
    expect(result.excludedLibs).toEqual([{ key: 'dup', reason: 'project-copy-wins' }]);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'dup--b.md'))).toBe(false);
  });

  it('demotes root: true rules with a warning and leaves every other byte alone', async () => {
    const original = '---\r\nroot: true\r\ndescription: Overview\r\napplyToSubDirectories: true\r\n---\r\n\r\n# Body\r\n';
    await addLib(globalRoot, 'sdk', { '.rulesync/rules/overview.md': original });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    const staged = await fs.readFile(path.join(result.rulesyncRoot, 'rules', 'sdk--overview.md'), 'utf8');
    expect(staged).toBe(original.replace('root: true', 'root: false'));
    expect(result.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/overview\.md.*root: true.*demoted/)]));
  });

  it('warns for a lib that ships scripts/ai-sync.sh and does not run it', async () => {
    const lib = await addLib(globalRoot, 'sdk', {
      '.rulesync/rules/a.md': '# a',
      'scripts/ai-sync.sh': '#!/usr/bin/env bash\ntouch "$THONNAS_PROJECT_ROOT/ai-sync-ran"\n',
    });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    expect(result.warnings).toEqual(expect.arrayContaining([expect.stringContaining('ships scripts/ai-sync.sh')]));
    expect(await fs.pathExists(path.join(lib, 'ai-sync-ran'))).toBe(false);
    expect(await fs.pathExists(path.join(globalRoot, 'ai-sync-ran'))).toBe(false);
  });

  it('writes a single global lib registry rule and no project registries', async () => {
    await addLib(globalRoot, 'sdk', { '.rulesync/rules/a.md': '# a' });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    const rules = (await fs.readdir(path.join(result.rulesyncRoot, 'rules'))).sort();
    expect(rules).toEqual(['sdk--a.md', 'thonnas-global-lib-registry.md']);
    expect(result.generated.libRegistryPath).toBe(path.join(result.rulesyncRoot, 'rules', 'thonnas-global-lib-registry.md'));
    expect(await fs.readFile(result.generated.libRegistryPath, 'utf8')).toMatch(/\| sdk \| @thonnas\/sdk \| 1\.0\.0 \|/);
  });

  it('stages no mcp, hooks, permissions or ignore files by default (AC-4.4)', async () => {
    await addLib(globalRoot, 'sdk', {
      '.rulesync/rules/a.md': '# a',
      '.rulesync/mcp.json': JSON.stringify({ mcpServers: { demo: { command: 'echo' } } }),
      '.rulesync/hooks.json': JSON.stringify({ hooks: { sessionStart: [] } }),
      '.rulesync/permissions.json': JSON.stringify({ permission: {} }),
      '.rulesync/.aiignore': 'secret',
    });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    for (const name of ['mcp.json', 'hooks.json', 'permissions.json', '.aiignore']) {
      expect(await fs.pathExists(path.join(result.rulesyncRoot, name))).toBe(false);
    }
  });

  it('stages mcp.json only when the mcp feature is requested', async () => {
    await addLib(globalRoot, 'sdk', {
      '.rulesync/rules/a.md': '# a',
      '.rulesync/mcp.json': JSON.stringify({ mcpServers: { demo: { command: 'echo' } } }),
    });

    const result = await aggregateRulesyncSources({
      projectRoot, scope: 'global', features: ['rules', 'mcp'], quiet: true,
    });

    expect((await fs.readJson(path.join(result.rulesyncRoot, 'mcp.json'))).mcpServers.demo.command).toBe('echo');
  });

  it('copies only the requested feature directories', async () => {
    await addLib(globalRoot, 'sdk', {
      '.rulesync/rules/a.md': '# a',
      '.rulesync/commands/c.md': 'c',
      '.rulesync/skills/s/SKILL.md': 's',
      '.rulesync/agents/g.md': 'g',
    });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', features: ['commands', 'subagents'], quiet: true });

    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'commands', 'c.md'))).toBe(true);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'subagents', 'g.md'))).toBe(true);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'skills'))).toBe(false);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'sdk--a.md'))).toBe(false);
  });

  it('keeps command and skill names bare and mirrors agents to subagents', async () => {
    await addLib(globalRoot, 'sdk', {
      '.rulesync/commands/plan.md': 'p',
      '.rulesync/skills/helper/SKILL.md': 's',
      '.rulesync/agents/planner.md': 'a',
    });

    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });

    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'commands', 'plan.md'))).toBe(true);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'skills', 'helper', 'SKILL.md'))).toBe(true);
    expect(await fs.pathExists(path.join(result.rulesyncRoot, 'subagents', 'planner.md'))).toBe(true);
  });

  it('returns no sources when no lib is installed globally', async () => {
    const result = await aggregateRulesyncSources({ projectRoot, scope: 'global', quiet: true });
    expect(result.sources).toEqual([]);
    expect(result.excludedLibs).toEqual([]);
  });

  describe('demoteRootRule', () => {
    it.each([
      ['LF', '---\nroot: true\ndescription: d\n---\n\nbody\n'],
      ['CRLF', '---\r\nroot: true\r\ndescription: d\r\n---\r\n\r\nbody\r\n'],
      ['quoted', '---\nroot: "true"\n---\nbody\n'],
    ])('demotes %s files and changes only the root line', (_name, input) => {
      const { content, demoted } = demoteRootRule(input);
      expect(demoted).toBe(true);
      expect(content.replace(/root: (?:"false"|false)/, 'root: X')).toBe(
        input.replace(/root: (?:"true"|true)/, 'root: X'),
      );
      expect(content).toMatch(/root: false/);
    });

    it.each([
      ['root: false', '---\nroot: false\n---\nbody\n'],
      ['no root key', '---\ndescription: d\n---\nbody\n'],
      ['no frontmatter', '# just a body\nroot: true\n'],
    ])('leaves %s untouched', (_name, input) => {
      expect(demoteRootRule(input)).toEqual({ content: input, demoted: false });
    });
  });
});

