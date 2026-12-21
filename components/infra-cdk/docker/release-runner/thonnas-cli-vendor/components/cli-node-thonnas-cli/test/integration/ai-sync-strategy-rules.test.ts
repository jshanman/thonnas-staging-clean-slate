import * as fs from 'fs-extra';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { TestWorkspace } from '../helpers/test-workspace';

/**
 * Strategy-scoped rule aggregation through the built CLI (arch-thonnas FEAT-001 US-16 / AC-17.1).
 * Mirrors ai-sync-command.test.ts: a temp project with an installed lib that declares a strategy spec with `rulesync`,
 * and a component whose `requires_strategies` activates it. Needs `npm run build` (dist/bin/thonnas.js) first.
 *
 * rulesync drops the custom `strategy:` / `stages:` frontmatter keys from every target it writes, so what must survive
 * to the generated outputs is the stage banner the aggregator stamps into the body (`> **Strategy rule:** ...`).
 */

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const describeIfDist = fs.existsSync(DIST_BIN) ? describe : describe.skip;

const FIXTURE_KEY = 'config.fixture.portable';
const RULE_A = ['---', 'description: fixture rule a', `strategy: ${FIXTURE_KEY}`, 'stages: [all]', '---', '', '# Fixture rule A', ''].join('\n');
const RULE_B = ['---', 'description: fixture rule b', `strategy: ${FIXTURE_KEY}`, 'stages: [code-it, verify]', '---', '', '# Fixture rule B', ''].join('\n');

describeIfDist('Integration: AI Sync strategy-scoped rules', () => {
  let workspace: TestWorkspace;
  let projectRoot: string;
  let componentPackagePath: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true, gitIgnoreEntries: ['.thonnas/'] });
    projectRoot = workspace.path;

    await fs.writeJson(path.join(projectRoot, 'thonnas-package.json'), {
      name: 'test-project',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    }, { spaces: 2 });

    const libRoot = path.join(projectRoot, '.thonnas', 'libs', 'arch-fixture');
    await fs.ensureDir(path.join(libRoot, 'spec', 'strategies'));
    await fs.ensureDir(path.join(libRoot, '.rulesync', 'strategies', 'config.fixture', 'rules'));
    await fs.writeJson(path.join(libRoot, 'thonnas-package.json'), {
      name: '@thonnas/arch-fixture',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'arch-fixture' },
    }, { spaces: 2 });
    await fs.writeJson(path.join(libRoot, 'spec', 'strategies', `${FIXTURE_KEY}.json`), {
      key: FIXTURE_KEY,
      rulesync: '.rulesync/strategies/config.fixture',
    }, { spaces: 2 });
    await fs.writeFile(path.join(libRoot, '.rulesync', 'strategies', 'config.fixture', 'rules', 'a.md'), RULE_A);
    await fs.writeFile(path.join(libRoot, '.rulesync', 'strategies', 'config.fixture', 'rules', 'b.md'), RULE_B);

    componentPackagePath = path.join(projectRoot, 'components', 'api', 'thonnas-package.json');
    await fs.ensureDir(path.join(projectRoot, 'components', 'api'));
    await fs.writeJson(componentPackagePath, {
      name: '@thonnas/api',
      version: '1.0.0',
      thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules', requires_strategies: [FIXTURE_KEY] },
    }, { spaces: 2 });
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  function sync(extraArgs: string[] = []) {
    return spawnSync('node', [DIST_BIN, '--quiet', ...extraArgs, 'ai', 'sync'], { cwd: projectRoot, encoding: 'utf8' });
  }

  async function strategyRuleFiles(): Promise<string[]> {
    const rulesDir = path.join(projectRoot, '.cursor', 'rules');
    if (!(await fs.pathExists(rulesDir))) return [];
    return (await fs.readdir(rulesDir)).filter((name) => name.startsWith(`strategy--${FIXTURE_KEY}--`)).sort();
  }

  it('emits strategy--<key>--<file> outputs carrying the stage banner when the strategy is active', async () => {
    const result = sync();
    expect(result.status).toBe(0);

    const files = await strategyRuleFiles();
    expect(files.map((name) => name.replace(/\.(md|mdc)$/, ''))).toEqual([
      `strategy--${FIXTURE_KEY}--a`,
      `strategy--${FIXTURE_KEY}--b`,
    ]);

    const bannerA = `> **Strategy rule:** \`${FIXTURE_KEY}\` — stages: all`;
    const bannerB = `> **Strategy rule:** \`${FIXTURE_KEY}\` — stages: code-it, verify`;
    const contentA = await fs.readFile(path.join(projectRoot, '.cursor', 'rules', files[0]), 'utf8');
    expect(contentA).toContain(bannerA);
    expect(contentA).toContain('# Fixture rule A');
    const contentB = await fs.readFile(path.join(projectRoot, '.cursor', 'rules', files[1]), 'utf8');
    expect(contentB).toContain(bannerB);

    // the same banner reaches the frontmatter-less AGENTS.md target
    await expect(fs.readFile(path.join(projectRoot, 'AGENTS.md'), 'utf8')).resolves.toContain(bannerB);

    // and the aggregate rulesync consumed kept the frontmatter byte-identical (rulesync, not the aggregator, drops it)
    const keep = spawnSync('node', [DIST_BIN, '--quiet', 'ai', 'sync', '--keep-temp'], { cwd: projectRoot, encoding: 'utf8' });
    expect(keep.status).toBe(0);
    const tmpRoot = path.join(projectRoot, '.thonnas', 'tmp');
    const tmpEntry = (await fs.readdir(tmpRoot)).find((entry) => entry.startsWith('rulesync-'))!;
    const aggregated = await fs.readFile(path.join(tmpRoot, tmpEntry, '.rulesync', 'rules', `strategy--${FIXTURE_KEY}--b.md`), 'utf8');
    expect(aggregated.startsWith(RULE_B.slice(0, RULE_B.indexOf('---\n\n#') + 4))).toBe(true);
    expect(aggregated).toContain(bannerB);
  }, 60000);

  it('lists the strategy source in --json output', async () => {
    const result = sync(['--json']);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout.trim().split('\n').pop() as string);
    expect(payload.ok).toBe(true);
    expect(payload.sources.filter((source: { kind: string }) => source.kind === 'strategy')).toEqual([
      expect.objectContaining({ kind: 'strategy', name: FIXTURE_KEY }),
    ]);
    expect(payload.warnings.filter((w: string) => w.startsWith('Strategy'))).toEqual([]);
  }, 30000);

  it('emits no strategy outputs once the requirement is removed (AC-16.3)', async () => {
    const pkg = await fs.readJson(componentPackagePath);
    delete pkg.thonnas.requires_strategies;
    await fs.writeJson(componentPackagePath, pkg, { spaces: 2 });

    const result = sync(['--json']);
    expect(result.status).toBe(0);
    expect(await strategyRuleFiles()).toEqual([]);
    const payload = JSON.parse(result.stdout.trim().split('\n').pop() as string);
    expect(payload.sources.some((source: { kind: string }) => source.kind === 'strategy')).toBe(false);
  }, 30000);
});

