import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { computeJourneysCoverage, buildBaseline, rawFigures } from '../journeys-coverage';
import { parsePercentOption, COVERAGE_TOOL_ERROR_EXIT_CODE } from '../coverage-config';
import { createCoverageFixture } from '../../../../test/helpers/coverage-fixture';

jest.setTimeout(60000);

async function write(root: string, rel: string, content: string): Promise<void> {
  const p = path.join(root, rel);
  await fs.mkdirp(path.dirname(p));
  await fs.writeFile(p, content, 'utf8');
}

const pkg = (name: string, type: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name, version: '1.0.0', thonnas: { package_type: type, ...extra } });

const journeys = (j: unknown[], useCases: Record<string, unknown> = {}) => JSON.stringify({ journeys: j, use_cases: useCases });
const journey = (id: string, scope: string, status: string, owned: string[], ids: string[]) => ({
  id, actor: { type: 'person' }, scope, steps: [{ id: 's1', description: 'd', use_case_ids: ids }], use_case_ids: ids, owned_paths: owned, status,
});

describe('journeys coverage: code-review fixes', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-coverage-review-')));
    await fs.mkdirp(path.join(root, '.thonnas'));
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('modules with the same folder name under different components get distinct, qualified row keys', async () => {
    for (const comp of ['alpha', 'beta']) {
      await write(root, `components/${comp}/thonnas-package.json`, pkg(`@d/${comp}`, 'component', { module_path: 'mods' }));
      await write(root, `components/${comp}/mods/auth/thonnas-package.json`, pkg(`@d/${comp}-auth`, 'module'));
      await write(root, `components/${comp}/mods/auth/a.ts`, `// @usecase Auth${comp}@1.0.0\nexport function f${comp}() { return 1; }\n`);
    }
    const report = await computeJourneysCoverage(root);
    const keys = report.units.map((u) => u.key).sort();
    expect(keys).toEqual(['alpha', 'alpha/auth', 'beta', 'beta/auth']);
    for (const key of ['alpha/auth', 'beta/auth']) expect(report.units.find((u) => u.key === key)!.items).toBe(1);
    expect(report.summary.items).toBe(2);
  });

  it('a per-unit threshold key that matches no unit is a tool error', async () => {
    await createCoverageFixture(root);
    await expect(computeJourneysCoverage(root, { thresholds: { per_unit: { typo: { journey_pct: 50 } } } })).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
    await expect(computeJourneysCoverage(root, { thresholds: { per_unit: { 'tm-x': { journey_pct: 50 } } } })).resolves.toBeDefined();
  });

  it('a scoped run skips the project-wide baseline comparison and says so', async () => {
    await createCoverageFixture(root);
    const full = await computeJourneysCoverage(root);
    const baseline = buildBaseline(full, rawFigures(full));
    baseline.use_case_pct = 99; // a project-wide drop that must NOT be attributed to a scoped run
    const scoped = await computeJourneysCoverage(root, { componentKey: 'api', baseline });
    expect(scoped.baseline!.regressions).toEqual([]);
    expect(scoped.baseline!.notes).toContain('scoped run: the project-wide comparison is skipped (only the reported units are compared)');
  });

  it('a baseline written with include_libs differing from the current run is skipped with a note', async () => {
    await createCoverageFixture(root);
    const full = await computeJourneysCoverage(root);
    const baseline = buildBaseline(full, rawFigures(full));
    expect(baseline.include_libs).toBe(false);
    const report = await computeJourneysCoverage(root, { baseline, includeLibs: true });
    expect(report.baseline!.regressions).toEqual([]);
    expect(report.baseline!.notes[0]).toContain('include_libs');
  });

  it('a journey only claims files inside its own unit (a broad glob must not reach another unit)', async () => {
    await write(root, 'components/a/thonnas-package.json', pkg('@d/a', 'component'));
    await write(root, 'components/b/thonnas-package.json', pkg('@d/b', 'component'));
    await write(root, 'components/a/thonnas-journeys.json', journeys([journey('a.j', 'component', 'active', ['**'], ['Shared'])]));
    await write(root, 'components/a/src/a.ts', '// @usecase Shared@1.0.0\nexport function inA() { return 1; }\n');
    await write(root, 'components/b/src/b.ts', '// @usecase Shared@1.0.0\nexport function inB() { return 1; }\n');
    const report = await computeJourneysCoverage(root);
    expect(report.units.find((u) => u.key === 'a')).toMatchObject({ items: 1, journey_linked: 1 });
    expect(report.units.find((u) => u.key === 'b')).toMatchObject({ items: 1, use_case_linked: 1, journey_linked: 0 });
  });

  it('declarations on the same line are siblings: a tag on one is not inherited by the other', async () => {
    await write(root, 'components/a/thonnas-package.json', pkg('@d/a', 'component'));
    await write(root, 'components/a/src/x.ts', '// @usecase One@1.0.0\nexport function a() { return 1; } export function b() { return 2; }\n');
    const row = (await computeJourneysCoverage(root)).units[0];
    expect(row.items).toBe(2);
    expect(row.use_case_linked).toBe(1); // only `a` (the tagged declaration); `b` is a sibling, not a descendant
    expect(row.inherited_use_case).toBe(0);
  });

  it('domain journey credit follows each domain\'s own names', async () => {
    await write(root, 'components/a/thonnas-package.json', pkg('@d/a', 'component'));
    await write(
      root,
      'components/a/thonnas-journeys.json',
      journeys([journey('a.j', 'component', 'active', ['src/**'], ['Linked'])], { Linked: { domain: 'alpha-domain' }, Unlinked: { domain: 'beta-domain' } }),
    );
    // one declaration tagged with two Names: Linked (on an active journey, domain alpha-domain) and Unlinked (no journey, domain beta-domain)
    await write(root, 'components/a/src/x.ts', '/**\n * @usecase Linked@1.0.0\n * @usecase Unlinked@1.0.0\n */\nexport function both() { return 1; }\n');
    const { summary } = await computeJourneysCoverage(root);
    expect(summary.domains['alpha-domain']).toEqual({ items: 1, journey_linked: 1, journey_pct: 100 });
    expect(summary.domains['beta-domain']).toEqual({ items: 1, journey_linked: 0, journey_pct: 0 });
  });

  it('threshold breach reports the actual with two decimals', async () => {
    await createCoverageFixture(root);
    const report = await computeJourneysCoverage(root, { thresholds: { use_case_pct: 61.5, per_unit: {} } });
    expect(report.breaches).toEqual([]); // 61.538 >= 61.5
    const breached = await computeJourneysCoverage(root, { thresholds: { use_case_pct: 61.6, per_unit: {} } });
    expect(breached.breaches).toEqual([{ scope: 'project', metric: 'use_case_pct', actual: 61.54, required: 61.6 }]);
  });

  it('parsePercentOption rejects empty, whitespace-only, hex and exponent forms', () => {
    for (const bad of ['', ' ', '0x10', '1e1', '+5', '5%']) {
      expect(() => parsePercentOption('--x', bad)).toThrow(expect.objectContaining({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE }));
    }
    expect(parsePercentOption('--x', ' 12.5 ')).toBe(12.5);
  });
});

