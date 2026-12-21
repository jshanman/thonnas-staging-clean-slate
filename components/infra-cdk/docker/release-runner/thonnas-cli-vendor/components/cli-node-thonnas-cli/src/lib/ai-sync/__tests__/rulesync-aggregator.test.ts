import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { aggregateRulesyncSources } from '../rulesync-aggregator';

describe('rulesync aggregator', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-rulesync-'));
    await fs.ensureDir(path.join(projectRoot, '.thonnas', 'libs', 'sdk'));
    await fs.ensureDir(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'));

    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk' },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', 'thonnas-package.json'), {
      name: '@thonnas/api',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules' },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health', 'thonnas-package.json'), {
      name: '@thonnas/tm-health',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    });

    await writeRulesyncCommand(path.join(projectRoot, '.thonnas', 'libs', 'sdk'), 'shared', 'lib');
    await writeRulesyncCommand(path.join(projectRoot, 'components', 'api'), 'shared', 'component');
    await writeRulesyncCommand(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), 'shared', 'module');
    await writeRulesyncCommand(projectRoot, 'shared', 'project');
    await writeRulesyncCommand(path.join(projectRoot, '.thonnas', 'libs', 'sdk'), 'lib-only', 'lib only');
    await writeRulesyncRule(path.join(projectRoot, 'components', 'api'), 'api-rule', '# API rule');
    await writeRulesyncRule(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), 'module-rule', '# Module rule');
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  async function writeRulesyncCommand(root: string, name: string, body: string): Promise<void> {
    const commandPath = path.join(root, '.rulesync', 'commands', `${name}.md`);
    await fs.ensureDir(path.dirname(commandPath));
    await fs.writeFile(commandPath, body);
  }

  async function writeRulesyncRule(root: string, name: string, body: string): Promise<void> {
    const rulePath = path.join(root, '.rulesync', 'rules', `${name}.md`);
    await fs.ensureDir(path.dirname(rulePath));
    await fs.writeFile(rulePath, body);
  }

  it('aggregates libs, components, modules, then project overrides deterministically', async () => {
    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    expect(result.sources.map((source) => source.kind)).toEqual(['lib', 'component', 'module', 'project']);
    expect(result.warnings).toHaveLength(3);
    await expect(fs.readFile(path.join(result.rulesyncRoot, 'commands', 'shared.md'), 'utf8')).resolves.toBe('project');
    await expect(fs.readFile(path.join(result.rulesyncRoot, 'commands', 'lib-only.md'), 'utf8')).resolves.toBe('lib only');
    await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--api-rule.md'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--tm-health--module-rule.md'))).resolves.toBe(true);
  });

  it('generates registry files without aggregating thonnas prompts', async () => {
    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    await expect(fs.pathExists(result.generated.componentRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(result.generated.moduleRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(result.generated.libRegistryPath)).resolves.toBe(true);
    await expect(fs.pathExists(path.join(projectRoot, '.thonnas', 'ai', 'prompt-manifest.json'))).resolves.toBe(false);
  });

  it('points the marketplace MCP server at the project registry', async () => {
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk', '.rulesync', 'mcp.json'), {
      mcpServers: { 'thonnas-marketplace': { url: 'http://beta.example/mcp', headersHelper: 'thonnas mcp-headers' }, other: { url: 'http://x/mcp' } },
    });
    await fs.ensureDir(path.join(projectRoot, 'project', 'preferences'));
    await fs.writeJson(path.join(projectRoot, 'project', 'preferences', 'thonnas-cli.json'), { registry_url: 'http://127.0.0.1:3051/' });

    const result = await aggregateRulesyncSources({ projectRoot });
    const merged = await fs.readJson(path.join(result.rulesyncRoot, 'mcp.json'));
    expect(merged.mcpServers['thonnas-marketplace'].url).toBe('http://127.0.0.1:3051/mcp');
    expect(merged.mcpServers['thonnas-marketplace'].headersHelper).toBe('thonnas mcp-headers');
    expect(merged.mcpServers.other.url).toBe('http://x/mcp');
  });

  it('merges mcp.json files with later source override warnings', async () => {
    await fs.writeJson(path.join(projectRoot, '.thonnas', 'libs', 'sdk', '.rulesync', 'mcp.json'), {
      mcpServers: {
        shared: { command: 'lib' },
        libOnly: { command: 'lib-only' },
      },
    });
    await fs.writeJson(path.join(projectRoot, 'components', 'api', '.rulesync', 'mcp.json'), {
      mcpServers: {
        shared: { command: 'component' },
      },
    });

    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    const merged = await fs.readJson(path.join(result.rulesyncRoot, 'mcp.json'));
    expect(merged.mcpServers.shared.command).toBe('component');
    expect(merged.mcpServers.libOnly.command).toBe('lib-only');
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('Rulesync MCP conflict: server "shared"'),
    ]));
  });

  it('runs each package scripts/ai-sync.sh before copying rulesync sources', async () => {
    const sdkRoot = path.join(projectRoot, '.thonnas', 'libs', 'sdk');
    const scriptPath = path.join(sdkRoot, 'scripts', 'ai-sync.sh');
    await fs.ensureDir(path.dirname(scriptPath));
    await fs.writeFile(
      scriptPath,
      `#!/usr/bin/env bash
set -e
mkdir -p "$THONNAS_PROJECT_ROOT/.thonnas/libs/sdk/.rulesync/rules"
echo "# generated by ai-sync.sh for $THONNAS_PROJECT_ROOT" > "$THONNAS_PROJECT_ROOT/.thonnas/libs/sdk/.rulesync/rules/hook-generated.md"
`,
    );

    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
    });

    const generatedPath = path.join(result.rulesyncRoot, 'rules', 'sdk--hook-generated.md');
    await expect(fs.pathExists(generatedPath)).resolves.toBe(true);
    await expect(fs.readFile(generatedPath, 'utf8')).resolves.toContain('generated by ai-sync.sh');
  });

  describe('strategy-scoped rules (FEAT-001 US-16)', () => {
    const FIXTURE_KEY = 'config.fixture.portable';
    const LEGACY_KEY = 'config.fixture.legacy';
    const RULE_A = '---\ndescription: fixture rule a\nstrategy: config.fixture.portable\nstages: [all]\n---\n\n# Fixture rule A\n';
    const RULE_B = '---\ndescription: fixture rule b\nstrategy: config.fixture.portable\nstages: [code-it, verify]\n---\n\n# Fixture rule B\n';
    const BANNER_A = '> **Strategy rule:** `config.fixture.portable` — stages: all';
    const BANNER_B = '> **Strategy rule:** `config.fixture.portable` — stages: code-it, verify';
    const BANNER_NONE = '> **Strategy rule:** `config.fixture.portable` — stages: none';
    const stamped = (rule: string, banner: string) => rule.replace('---\n\n#', `---\n\n${banner}\n\n#`);
    let libRoot: string;

    beforeEach(async () => {
      libRoot = path.join(projectRoot, '.thonnas', 'libs', 'arch-fixture');
      await fs.ensureDir(path.join(libRoot, 'spec', 'strategies'));
      await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
        name: '@thonnas/arch-fixture',
        version: '1.0.0',
        thonnas: { package_type: 'lib', key: 'arch-fixture' },
      });
      await fs.writeJson(path.join(libRoot, 'spec', 'strategies', `${FIXTURE_KEY}.json`), {
        key: FIXTURE_KEY,
        rulesync: '.rulesync/strategies/config.fixture',
        supersedes: [LEGACY_KEY],
      });
      await fs.writeJson(path.join(libRoot, 'spec', 'strategies', `${LEGACY_KEY}.json`), {
        key: LEGACY_KEY,
        superseded_by: FIXTURE_KEY,
      });
      await writeStrategyRule('a.md', RULE_A);
      await writeStrategyRule('b.md', RULE_B);
    });

    async function writeStrategyRule(name: string, body: string): Promise<void> {
      const file = path.join(libRoot, '.rulesync', 'strategies', 'config.fixture', 'rules', name);
      await fs.ensureDir(path.dirname(file));
      await fs.writeFile(file, body);
    }

    async function setComponentRequires(entries: unknown[]): Promise<void> {
      const file = path.join(projectRoot, 'components', 'api', 'thonnas-package.json');
      const pkg = await fs.readJson(file);
      pkg.thonnas.requires_strategies = entries;
      await fs.writeJson(file, pkg);
    }

    async function setModuleImplements(keys: string[]): Promise<void> {
      const file = path.join(projectRoot, 'components', 'api', 'modules', 'tm-health', 'thonnas-package.json');
      const pkg = await fs.readJson(file);
      pkg.thonnas.implements_strategies = keys;
      await fs.writeJson(file, pkg);
    }

    function run() {
      return aggregateRulesyncSources({
        projectRoot,
        tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-test'),
      });
    }

    const strategyRule = (result: { rulesyncRoot: string }, name: string) =>
      path.join(result.rulesyncRoot, 'rules', `strategy--${FIXTURE_KEY}--${name}`);

    // the fixture lib has .rulesync content (its strategies/ folder), so it is also an ordinary 'lib' source
    it('copies nothing and lists no strategy source when no package declares the strategy (AC-16.3)', async () => {
      const result = await run();
      expect(result.sources.map((source) => source.kind)).toEqual(['lib', 'lib', 'component', 'module', 'project']);
      const rules = await fs.readdir(path.join(result.rulesyncRoot, 'rules'));
      expect(rules.filter((name) => name.startsWith('strategy--'))).toEqual([]);
      expect(result.warnings.filter((w) => w.startsWith('Strategy'))).toEqual([]);
    });

    it('copies the rules as strategy--<key>--<file> with the frontmatter byte-identical and the stage banner stamped, ordered after libs and before components (AC-16.1, AC-16.2, AC-17.1)', async () => {
      await setComponentRequires([{ purpose: 'gating', strategy: FIXTURE_KEY }]);
      const result = await run();
      expect(result.sources.map((source) => source.kind)).toEqual(['lib', 'lib', 'strategy', 'component', 'module', 'project']);
      const strategySource = result.sources.find((source) => source.kind === 'strategy')!;
      expect(strategySource).toMatchObject({
        name: FIXTURE_KEY,
        path: libRoot,
        rulesyncPath: path.join(libRoot, '.rulesync', 'strategies', 'config.fixture'),
        rulePrefix: `strategy--${FIXTURE_KEY}`,
      });
      const copiedA = await fs.readFile(strategyRule(result, 'a.md'), 'utf8');
      expect(copiedA).toBe(stamped(RULE_A, BANNER_A));
      expect(copiedA.startsWith(RULE_A.slice(0, RULE_A.indexOf('---\n\n#') + 4))).toBe(true);
      await expect(fs.readFile(strategyRule(result, 'b.md'), 'utf8')).resolves.toBe(stamped(RULE_B, BANNER_B));
      // the strategy folder's own files other than rules/ (README etc.) are not aggregated
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'README.md'))).resolves.toBe(false);
    });

    it('activates through a module implementing the superseded key (AC-16.1)', async () => {
      await setModuleImplements([LEGACY_KEY]);
      const result = await run();
      expect(result.sources.filter((source) => source.kind === 'strategy').map((source) => ({ name: source.name, activatedBy: source.activatedBy }))).toEqual([
        { name: FIXTURE_KEY, activatedBy: LEGACY_KEY },
      ]);
      await expect(fs.pathExists(strategyRule(result, 'a.md'))).resolves.toBe(true);
      await expect(fs.pathExists(strategyRule(result, 'b.md'))).resolves.toBe(true);
      expect(result.warnings.filter((w) => w.startsWith('Strategy rule frontmatter'))).toEqual([]);
    });

    it('activates through the project root thonnas-package.json (AC-16.1)', async () => {
      const file = path.join(projectRoot, 'thonnas-package.json');
      const pkg = await fs.readJson(file);
      pkg.thonnas.requires_strategies = [FIXTURE_KEY];
      await fs.writeJson(file, pkg);
      const result = await run();
      expect(result.sources.some((source) => source.kind === 'strategy')).toBe(true);
    });

    it('warns and copies nothing for a rulesync folder whose rules/ is missing; other sources unaffected (AC-16.4)', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await fs.remove(path.join(libRoot, '.rulesync', 'strategies', 'config.fixture', 'rules'));
      const result = await run();
      expect(result.sources.map((source) => source.kind)).toEqual(['lib', 'lib', 'component', 'module', 'project']);
      const missing = result.warnings.filter((w) => w.startsWith('Strategy rules missing:'));
      expect(missing).toHaveLength(1);
      expect(missing[0]).toContain(`strategy "${FIXTURE_KEY}" declares rulesync ".rulesync/strategies/config.fixture" in lib "arch-fixture"`);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--api-rule.md'))).resolves.toBe(true);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'commands', 'shared.md'))).resolves.toBe(true);
    });

    it('skips a module rule that duplicates an active contract rule basename, with the AC-16.5 warning', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await writeRulesyncRule(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), 'a', '# provider copy of a');
      const result = await run();
      const conflicts = result.warnings.filter((w) => w.startsWith('Rulesync strategy-rule conflict:'));
      expect(conflicts).toEqual([
        `Rulesync strategy-rule conflict: module "@thonnas/api:@thonnas/tm-health" ships "a.md", which duplicates contract rule "a.md" of strategy "${FIXTURE_KEY}" (owned by lib "arch-fixture"); provider packages may ship provider-specific rules only — file skipped.`,
      ]);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--tm-health--a.md'))).resolves.toBe(false);
      await expect(fs.readFile(strategyRule(result, 'a.md'), 'utf8')).resolves.toBe(stamped(RULE_A, BANNER_A));
      // the module's other rule is still copied
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'api--tm-health--module-rule.md'))).resolves.toBe(true);
    });

    it('matches duplicates by basename across subdirectories of a module rules/ folder (AC-16.5)', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await writeRulesyncRule(path.join(projectRoot, 'components', 'api', 'modules', 'tm-health'), path.join('sub', 'a'), '# nested provider copy of a');
      const result = await run();
      expect(result.warnings.filter((w) => w.startsWith('Rulesync strategy-rule conflict:'))).toHaveLength(1);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'sub', 'api--tm-health--a.md'))).resolves.toBe(false);
    });

    it('does not apply the duplicate check to libs or the project (AC-16.5 scope)', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await writeRulesyncRule(path.join(projectRoot, '.thonnas', 'libs', 'sdk'), 'a', '# sdk a');
      await writeRulesyncRule(projectRoot, 'a', '# project a');
      const result = await run();
      expect(result.warnings.filter((w) => w.startsWith('Rulesync strategy-rule conflict:'))).toEqual([]);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'sdk--a.md'))).resolves.toBe(true);
      await expect(fs.pathExists(path.join(result.rulesyncRoot, 'rules', 'a.md'))).resolves.toBe(true);
    });

    it('raises no Rulesync conflict warning for strategy files', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      const result = await run();
      expect(result.warnings.filter((w) => w.startsWith('Rulesync conflict:') && w.includes('strategy--'))).toEqual([]);
      expect(result.warnings.filter((w) => w.includes('strategy "'))).toEqual([]);
    });

    it('warns when a rule frontmatter names another strategy or lacks strategy/stages, and still copies it (AC-17.1)', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await writeStrategyRule('c.md', '---\nstrategy: config.other\nstages: [all]\n---\n# c\n');
      await writeStrategyRule('d.md', '# no frontmatter\n');
      await writeStrategyRule('e.md', '---\nstrategy: config.fixture.portable\nstages: []\n---\n# e\n');
      const result = await run();
      expect(result.warnings.filter((w) => w.startsWith('Strategy rule frontmatter:')).sort()).toEqual([
        `Strategy rule frontmatter: ".rulesync/strategies/config.fixture/rules/c.md" declares strategy "config.other" but is activated by "${FIXTURE_KEY}"`,
        `Strategy rule frontmatter: ".rulesync/strategies/config.fixture/rules/d.md" declares no stages; stamped as "none" (applies at no stage) for strategy "${FIXTURE_KEY}"`,
        `Strategy rule frontmatter: ".rulesync/strategies/config.fixture/rules/d.md" declares no strategy but is activated by "${FIXTURE_KEY}"`,
        `Strategy rule frontmatter: ".rulesync/strategies/config.fixture/rules/e.md" declares no stages; stamped as "none" (applies at no stage) for strategy "${FIXTURE_KEY}"`,
      ]);
      await expect(fs.readFile(strategyRule(result, 'c.md'), 'utf8')).resolves.toBe(`---\nstrategy: config.other\nstages: [all]\n---\n\n${BANNER_A}\n\n# c\n`);
      await expect(fs.readFile(strategyRule(result, 'd.md'), 'utf8')).resolves.toBe(`${BANNER_NONE}\n\n# no frontmatter\n`);
      await expect(fs.readFile(strategyRule(result, 'e.md'), 'utf8')).resolves.toBe(`---\nstrategy: config.fixture.portable\nstages: []\n---\n\n${BANNER_NONE}\n\n# e\n`);
    });

    it('names the activating superseded key in the frontmatter warning', async () => {
      await setModuleImplements([LEGACY_KEY]);
      await writeStrategyRule('c.md', '---\nstrategy: config.other\nstages: [all]\n---\n# c\n');
      const result = await run();
      expect(result.warnings.filter((w) => w.startsWith('Strategy rule frontmatter:'))).toEqual([
        `Strategy rule frontmatter: ".rulesync/strategies/config.fixture/rules/c.md" declares strategy "config.other" but is activated by "${LEGACY_KEY}"`,
      ]);
    });

    it('stamps a block-list stages: declaration and warns on a malformed project thonnas-package.json', async () => {
      await setComponentRequires([FIXTURE_KEY]);
      await writeStrategyRule('f.md', '---\nstrategy: config.fixture.portable\nstages:\n  - plan-req\n  - plan-req-review\n---\n# f\n');
      await fs.writeFile(path.join(projectRoot, 'thonnas-package.json'), '{ not json');
      const result = await run();
      await expect(fs.readFile(strategyRule(result, 'f.md'), 'utf8')).resolves.toContain('> **Strategy rule:** `config.fixture.portable` — stages: plan-req, plan-req-review');
      expect(result.warnings.filter((w) => w.startsWith('Project thonnas-package.json skipped:'))).toHaveLength(1);
    });
  });
});

