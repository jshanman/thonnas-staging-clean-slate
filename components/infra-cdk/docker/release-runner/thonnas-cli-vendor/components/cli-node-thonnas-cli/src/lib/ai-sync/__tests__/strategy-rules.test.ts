import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DiscoveredLib } from '../../discovery';
import { ThonnasPackage } from '../../types';
import {
  STRATEGY_RULE_PREFIX,
  collectActiveStrategies,
  loadStrategySpecs,
  readRuleFrontmatter,
  renderStrategyRuleBanner,
  resolveStrategyRuleSources,
  stampStrategyRuleBanner,
  STRATEGY_RULE_BANNER,
  STRATEGY_RULE_NO_STAGES,
} from '../strategy-rules';

function pkg(thonnas: ThonnasPackage['thonnas'], name = 'pkg'): { name: string; package: ThonnasPackage } {
  return { name, package: { name, version: '1.0.0', thonnas } };
}

describe('collectActiveStrategies (AC-16.1)', () => {
  it('unions implements_strategies across libs, components, modules and the project', () => {
    const active = collectActiveStrategies([
      pkg({ implements_strategies: ['a'] }, 'project'),
      pkg({ package_type: 'lib', implements_strategies: ['b'] }, 'lib'),
      pkg({ package_type: 'component', implements_strategies: ['c'] }, 'component'),
      pkg({ package_type: 'module', implements_strategies: ['d'] }, 'module'),
    ]);
    expect([...active].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('includes requires_strategies in bare string form', () => {
    const active = collectActiveStrategies([pkg({ package_type: 'component', requires_strategies: ['config.fixture.portable'] })]);
    expect(active.has('config.fixture.portable')).toBe(true);
  });

  it('includes requires_strategies in { purpose, strategy } object form', () => {
    const active = collectActiveStrategies([
      pkg({ package_type: 'module', requires_strategies: [{ purpose: 'gating', strategy: 'config.fixture.portable' }] }),
    ]);
    expect(active.has('config.fixture.portable')).toBe(true);
  });

  it('collapses duplicates declared by several packages', () => {
    const active = collectActiveStrategies([
      pkg({ package_type: 'component', implements_strategies: ['x'], requires_strategies: ['x'] }),
      pkg({ package_type: 'module', requires_strategies: [{ purpose: 'p', strategy: 'x' }] }),
    ]);
    expect([...active]).toEqual(['x']);
  });

  it('returns an empty set when no package declares a strategy', () => {
    expect(collectActiveStrategies([pkg({ package_type: 'component' }), pkg({}, 'project')]).size).toBe(0);
  });

  it('ignores malformed entries (empty strings, objects without strategy)', () => {
    const active = collectActiveStrategies([
      pkg({ package_type: 'component', implements_strategies: [''], requires_strategies: [{ purpose: 'p' } as any, 'ok'] }),
    ]);
    expect([...active]).toEqual(['ok']);
  });
});

describe('loadStrategySpecs / resolveStrategyRuleSources (AC-16.2, AC-16.4)', () => {
  let root: string;
  let lib: DiscoveredLib;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-strategy-rules-'));
    const libPath = path.join(root, '.thonnas', 'libs', 'arch-fixture');
    await fs.ensureDir(path.join(libPath, 'spec', 'strategies'));
    lib = {
      name: '@thonnas/arch-fixture',
      version: '1.0.0',
      path: libPath,
      packagePath: path.join(libPath, 'thonnas-package.json'),
      package: { name: '@thonnas/arch-fixture', version: '1.0.0', thonnas: { package_type: 'lib', key: 'arch-fixture' } },
      key: 'arch-fixture',
    };
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  async function writeSpec(name: string, data: unknown): Promise<void> {
    const file = path.join(lib.path, 'spec', 'strategies', name);
    if (typeof data === 'string') await fs.writeFile(file, data);
    else await fs.writeJson(file, data);
  }

  async function writeRule(folder: string, name: string, body = '---\nstrategy: config.fixture.portable\nstages: [all]\n---\n# rule\n'): Promise<void> {
    const file = path.join(lib.path, folder, 'rules', name);
    await fs.ensureDir(path.dirname(file));
    await fs.writeFile(file, body);
  }

  it('loads every spec except TEMPLATE.json with its rulesync and supersedes', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture', supersedes: ['config.fixture.legacy'] });
    await writeSpec('config.fixture.legacy.json', { key: 'config.fixture.legacy', superseded_by: 'config.fixture.portable' });
    await writeSpec('TEMPLATE.json', { key: 'TEMPLATE' });
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    expect([...specs.keys()].sort()).toEqual(['config.fixture.legacy', 'config.fixture.portable']);
    expect(specs.get('config.fixture.portable')).toMatchObject({ rulesync: '.rulesync/strategies/config.fixture', supersedes: ['config.fixture.legacy'], lib });
    expect(specs.get('config.fixture.legacy')).toMatchObject({ rulesync: undefined, supersedes: [] });
    expect(warnings).toEqual([]);
  });

  it('skips malformed JSON with a warning naming the file and lib', async () => {
    await writeSpec('broken.json', '{ not json');
    await writeSpec('ok.json', { key: 'ok' });
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    expect([...specs.keys()]).toEqual(['ok']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Strategy spec skipped: .*broken\.json in lib "arch-fixture" is not valid JSON/);
  });

  it('skips a spec without a string key with a warning', async () => {
    await writeSpec('nokey.json', { rulesync: '.rulesync/strategies/x' });
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    expect(specs.size).toBe(0);
    expect(warnings[0]).toContain('has no string "key"');
  });

  it('keeps the first declaration when two libs declare the same key, with a warning', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture' });
    const otherPath = path.join(root, '.thonnas', 'libs', 'other');
    await fs.ensureDir(path.join(otherPath, 'spec', 'strategies'));
    await fs.writeJson(path.join(otherPath, 'spec', 'strategies', 'config.fixture.portable.json'), { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/dup' });
    const other: DiscoveredLib = { ...lib, name: '@thonnas/other', path: otherPath, packagePath: path.join(otherPath, 'thonnas-package.json'), key: 'other' };
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([other, lib], warnings);
    expect(specs.get('config.fixture.portable')!.lib.key).toBe('arch-fixture');
    expect(warnings).toEqual([
      'Strategy spec skipped: "config.fixture.portable" in lib "other" is already declared by lib "arch-fixture"; the first declaration wins.',
    ]);
  });

  it('ignores libs without spec/strategies', async () => {
    await fs.remove(path.join(lib.path, 'spec'));
    const warnings: string[] = [];
    expect((await loadStrategySpecs([lib], warnings)).size).toBe(0);
    expect(warnings).toEqual([]);
  });

  it('yields no source for an active spec without rulesync', async () => {
    await writeSpec('config.fixture.legacy.json', { key: 'config.fixture.legacy' });
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['config.fixture.legacy']), specs, warnings);
    expect(sources).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('yields no source when the strategy is not in the active set', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture' });
    await writeRule('.rulesync/strategies/config.fixture', 'a.md');
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    expect(await resolveStrategyRuleSources(new Set(['something.else']), specs, warnings)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('yields a source activated by the spec key itself', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture' });
    await writeRule('.rulesync/strategies/config.fixture', 'a.md');
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['config.fixture.portable']), specs, warnings);
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      key: 'config.fixture.portable',
      activatedBy: 'config.fixture.portable',
      rulesyncPath: path.join(lib.path, '.rulesync', 'strategies', 'config.fixture'),
      rulesDir: path.join(lib.path, '.rulesync', 'strategies', 'config.fixture', 'rules'),
    });
  });

  it('yields a source activated through a superseded key, with activatedBy = that key', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture', supersedes: ['config.fixture.legacy'] });
    await writeSpec('config.fixture.legacy.json', { key: 'config.fixture.legacy', superseded_by: 'config.fixture.portable' });
    await writeRule('.rulesync/strategies/config.fixture', 'a.md');
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['config.fixture.legacy']), specs, warnings);
    expect(sources.map((s) => [s.key, s.activatedBy])).toEqual([['config.fixture.portable', 'config.fixture.legacy']]);
  });

  it('warns and yields nothing when the declared rules/ directory is missing', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.missing' });
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['config.fixture.portable']), specs, warnings);
    expect(sources).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toBe(
      `Strategy rules missing: strategy "config.fixture.portable" declares rulesync ".rulesync/strategies/config.missing" in lib "arch-fixture" but ${path.join(lib.path, '.rulesync', 'strategies', 'config.missing', 'rules').replace(/\\/g, '/')} does not exist.`,
    );
  });

  it('warns and yields nothing when the rules/ directory exists but is empty', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture' });
    await fs.ensureDir(path.join(lib.path, '.rulesync', 'strategies', 'config.fixture', 'rules'));
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['config.fixture.portable']), specs, warnings);
    expect(sources).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Strategy rules missing: strategy "config.fixture.portable" .* contains no rule files\.$/);
  });

  it('lists the rule files of a source (walked once, nested files included)', async () => {
    await writeSpec('config.fixture.portable.json', { key: 'config.fixture.portable', rulesync: '.rulesync/strategies/config.fixture' });
    await writeRule('.rulesync/strategies/config.fixture', 'b.md');
    await writeRule('.rulesync/strategies/config.fixture', path.join('sub', 'a.md'));
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const [source] = await resolveStrategyRuleSources(new Set(['config.fixture.portable']), specs, warnings);
    expect(source.ruleFiles.map((f) => path.relative(source.rulesDir, f).replace(/\\/g, '/'))).toEqual(['b.md', 'sub/a.md']);
  });

  it('returns sources sorted by key', async () => {
    await writeSpec('b.json', { key: 'b', rulesync: '.rulesync/strategies/b' });
    await writeSpec('a.json', { key: 'a', rulesync: '.rulesync/strategies/a' });
    await writeRule('.rulesync/strategies/a', 'r.md');
    await writeRule('.rulesync/strategies/b', 'r.md');
    const warnings: string[] = [];
    const specs = await loadStrategySpecs([lib], warnings);
    const sources = await resolveStrategyRuleSources(new Set(['a', 'b']), specs, warnings);
    expect(sources.map((s) => s.key)).toEqual(['a', 'b']);
  });
});

describe('readRuleFrontmatter / stage banner (AC-17.1)', () => {
  it('reads the strategy: scalar and the stages: flow list from YAML frontmatter', () => {
    const fm = readRuleFrontmatter('---\ndescription: x\nstrategy: config.fixture.portable\nstages: [code-it, verify]\n---\n# body\n');
    expect(fm).toMatchObject({ strategy: 'config.fixture.portable', stages: ['code-it', 'verify'] });
  });

  it('accepts CRLF line endings and quoted values', () => {
    const fm = readRuleFrontmatter('---\r\nstrategy: "config.fixture.portable"\r\nstages: ["all"]\r\n---\r\n# body');
    expect(fm).toMatchObject({ strategy: 'config.fixture.portable', stages: ['all'] });
  });

  it('reads the YAML block-list form of stages:', () => {
    const fm = readRuleFrontmatter('---\nstrategy: k\nstages:\n  - code-it\n  - "verify"\ndescription: x\n---\n# body');
    expect(fm).toMatchObject({ strategy: 'k', stages: ['code-it', 'verify'] });
  });

  it('reads a column-0 YAML block list of stages:', () => {
    expect(readRuleFrontmatter('---\nstrategy: k\nstages:\n- code-it\n- verify\n---\n# body')).toMatchObject({ stages: ['code-it', 'verify'] });
  });

  it('reads an empty flow list as an empty stages array (not undefined)', () => {
    expect(readRuleFrontmatter('---\nstrategy: k\nstages: []\n---\n# body')).toMatchObject({ stages: [] });
  });

  it('returns undefined without frontmatter, and undefined fields for missing lines', () => {
    expect(readRuleFrontmatter('# no frontmatter\nstrategy: nope\n')).toBeUndefined();
    expect(readRuleFrontmatter('---\ndescription: x\n---\n# body')).toMatchObject({ strategy: undefined, stages: undefined });
  });

  it('stamps the banner as the first body line and keeps the frontmatter byte-identical', () => {
    const source = '---\ndescription: x\nstrategy: k\nstages: [all]\n---\n\n# body\n';
    const stamped = stampStrategyRuleBanner(source, 'k', ['all']);
    expect(stamped).toBe('---\ndescription: x\nstrategy: k\nstages: [all]\n---\n\n> **Strategy rule:** `k` — stages: all\n\n# body\n');
    expect(stamped.startsWith(source.slice(0, source.indexOf('\n\n# body')))).toBe(true);
  });

  it('stamps the banner at the top when the file has no frontmatter', () => {
    expect(stampStrategyRuleBanner('# body\n', 'k', ['code-it'])).toBe('> **Strategy rule:** `k` — stages: code-it\n\n# body\n');
  });

  it('uses the file\'s own CRLF line endings when stamping', () => {
    const stamped = stampStrategyRuleBanner('---\r\nstrategy: k\r\nstages: [all]\r\n---\r\n\r\n# body\r\n', 'k', ['all']);
    expect(stamped).toBe('---\r\nstrategy: k\r\nstages: [all]\r\n---\r\n\r\n> **Strategy rule:** `k` — stages: all\r\n\r\n# body\r\n');
    expect(stamped.includes('\n\n')).toBe(false);
  });

  it('is idempotent: a rule that already opens with the banner is returned unchanged', () => {
    const once = stampStrategyRuleBanner('---\nstrategy: k\nstages: [all]\n---\n\n# body\n', 'k', ['all']);
    expect(stampStrategyRuleBanner(once, 'k', ['all'])).toBe(once);
    expect(stampStrategyRuleBanner('> **Strategy rule:** `k` — stages: all\n\n# body\n', 'k', ['all'])).toBe('> **Strategy rule:** `k` — stages: all\n\n# body\n');
  });

  it('replaces a stale banner instead of keeping it', () => {
    const stale = '---\nstrategy: k\nstages: [verify]\n---\n\n> **Strategy rule:** `old` — stages: all\n\n# body\n';
    expect(stampStrategyRuleBanner(stale, 'k', ['verify'])).toBe('---\nstrategy: k\nstages: [verify]\n---\n\n> **Strategy rule:** `k` — stages: verify\n\n# body\n');
  });

  it('pins the no-stages banner value', () => {
    expect(STRATEGY_RULE_NO_STAGES).toBe('none');
    expect(renderStrategyRuleBanner('k', [STRATEGY_RULE_NO_STAGES])).toBe('> **Strategy rule:** `k` — stages: none');
  });

  it('pins the banner shape, its marker and the aggregate prefix', () => {
    expect(renderStrategyRuleBanner('config.fixture.portable', ['plan-req', 'plan-req-review'])).toBe(
      '> **Strategy rule:** `config.fixture.portable` — stages: plan-req, plan-req-review',
    );
    expect(STRATEGY_RULE_BANNER).toBe('Strategy rule:');
    expect(STRATEGY_RULE_PREFIX).toBe('strategy--');
  });
});

