import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { computeJourneysCoverage, buildBaseline, rawFigures, readBaseline, CoverageReport } from '../journeys-coverage';
import { resolveExcludes, COVERAGE_TOOL_ERROR_EXIT_CODE } from '../coverage-config';
import { createCoverageFixture } from '../../../../test/helpers/coverage-fixture';

jest.setTimeout(60000);

// Expected numbers: phases/phase-3/fixture-cov-expectations.md (hand-computed before the implementation existed)
describe('computeJourneysCoverage (fixture-cov)', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-coverage-')));
    await createCoverageFixture(root);
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  const row = (report: CoverageReport, key: string) => report.units.find((u) => u.key === key)!;

  it('unit rows match the hand-computed numbers', async () => {
    const report = await computeJourneysCoverage(root);
    const api = row(report, 'api');
    expect(api).toMatchObject({ kind: 'component', items: 9, use_case_linked: 6, direct_use_case: 4, inherited_use_case: 2, use_case_pct: 66.7, journey_linked: 5, journey_pct: 55.6, owned_paths_only_files: 0 });
    expect(api.lines).toMatchObject({ total: 14, use_case_linked: 8, use_case_pct: 57.1, journey_linked: 6, journey_pct: 42.9 });
    expect(api.declaration_items).toBe(7);
    expect(api.file_items).toBe(2);
    expect(api.unparsed_files).toEqual(['components/api/src/native.go']);

    const tmx = row(report, 'tm-x');
    expect(tmx).toMatchObject({ kind: 'module', items: 2, use_case_linked: 1, use_case_pct: 50, journey_linked: 1, journey_pct: 50 });
    expect(tmx.lines).toMatchObject({ total: 3, use_case_linked: 1, use_case_pct: 33.3, journey_linked: 1, journey_pct: 33.3 });

    const project = row(report, 'project');
    expect(project).toMatchObject({ kind: 'project', items: 2, use_case_linked: 1, journey_linked: 1, use_case_pct: 50, journey_pct: 50 });
    expect(project.lines).toMatchObject({ total: 3, use_case_linked: 1, journey_linked: 1 });
    // scripts/other.ts matches proj.flow's owned_paths but holds no journey-linked item
    expect(project.owned_paths_only_files).toBe(1);
    expect(tmx.owned_paths_only_files).toBe(0);
    expect(report.units.map((u) => u.key)).toEqual(['api', 'project', 'tm-x']);
  });

  it('project-wide summary matches, excluded files are absent, schema is versioned', async () => {
    const report = await computeJourneysCoverage(root);
    expect(report.schema_version).toBe(1);
    expect(report.summary).toMatchObject({ items: 13, use_case_linked: 8, direct_use_case: 6, inherited_use_case: 2, use_case_pct: 61.5, journey_linked: 7, journey_pct: 53.8 });
    expect(report.summary.lines).toMatchObject({ total: 20, use_case_linked: 10, use_case_pct: 50, journey_linked: 8, journey_pct: 40 });
    const allFiles = report.units.flatMap((u) => u.uncovered_files.map((f) => f.file));
    for (const excluded of ['orders.test.ts', 'gen.ts', 'types.d.ts']) expect(allFiles.join(',')).not.toContain(excluded);
    expect(report.mode).toEqual({ direct_only: false, include_libs: false });
    expect(report.breaches).toEqual([]);
    expect(report.baseline).toBeNull();
  });

  it('--direct-only drops inherited coverage', async () => {
    const report = await computeJourneysCoverage(root, { directOnly: true });
    expect(row(report, 'api')).toMatchObject({ use_case_linked: 4, use_case_pct: 44.4, journey_linked: 3, journey_pct: 33.3, inherited_use_case: 0 });
    expect(report.summary).toMatchObject({ use_case_linked: 6, use_case_pct: 46.2, journey_linked: 5, journey_pct: 38.5 });
  });

  it('domain rollup counts only tagged items with a domain; untagged is a separate items-only bucket', async () => {
    const { summary } = await computeJourneysCoverage(root);
    expect(summary.domains).toEqual({
      loyalty: { items: 1, journey_linked: 1, journey_pct: 100 },
      'order-management': { items: 5, journey_linked: 4, journey_pct: 80 },
      payments: { items: 1, journey_linked: 1, journey_pct: 100 },
      platform: { items: 1, journey_linked: 1, journey_pct: 100 },
      '(untagged)': { items: 5 },
    });
    expect(Object.keys(summary.domains)).toEqual(['loyalty', 'order-management', 'payments', 'platform', '(untagged)']);
  });

  it('top uncovered files are ordered by items, lines, then path and respect --top', async () => {
    const full = await computeJourneysCoverage(root);
    expect(full.summary.uncovered_files.map((f) => f.file)).toEqual([
      'components/api/src/orders.ts',
      'components/api/src/handlers.ts',
      'components/api/src/modules/tm-x/src/x.ts',
      'components/api/src/consts.ts',
      'scripts/other.ts',
    ]);
    expect(full.summary.uncovered_files[0]).toMatchObject({ items: 1, lines: 3, unit: 'api' });
    const topTwo = await computeJourneysCoverage(root, { top: 2 });
    expect(topTwo.summary.uncovered_files.map((f) => f.file)).toEqual(['components/api/src/orders.ts', 'components/api/src/handlers.ts']);
  });

  it('draft journeys do not count toward journey coverage (native.go is use-case-linked only)', async () => {
    const report = await computeJourneysCoverage(root);
    const api = row(report, 'api');
    expect(api.use_case_linked - api.journey_linked).toBe(1);
  });

  it('scoping applies to reported rows only; assignment still uses the full unit list', async () => {
    const moduleOnly = await computeJourneysCoverage(root, { moduleKey: 'tm-x' });
    // --module keeps components in scope (existing applyScope semantics) but tm-x files are still assigned to tm-x
    expect(moduleOnly.units.find((u) => u.key === 'tm-x')).toMatchObject({ items: 2 });
    expect(moduleOnly.units.find((u) => u.key === 'api')).toMatchObject({ items: 9 });
    const componentOnly = await computeJourneysCoverage(root, { componentKey: 'api' });
    expect(componentOnly.units.map((u) => u.key)).toEqual(['api', 'tm-x']);
    expect(componentOnly.summary.items).toBe(11);
  });

  it('config excludes change the denominator', async () => {
    const report = await computeJourneysCoverage(root, { excludes: resolveExcludes(['consts.ts'.replace('consts.ts', '*/consts.ts')]) });
    expect(row(report, 'api').items).toBe(8);
  });

  it('is deterministic apart from generated_at', async () => {
    const a = await computeJourneysCoverage(root);
    const b = await computeJourneysCoverage(root);
    expect({ ...a, generated_at: '' }).toEqual({ ...b, generated_at: '' });
  });

  describe('thresholds', () => {
    it('pass at the measured values and breach just above them (project and per unit)', async () => {
      const pass = await computeJourneysCoverage(root, { thresholds: { use_case_pct: 61.5, journey_pct: 53.8, per_unit: {} } });
      expect(pass.breaches).toEqual([]);
      const breach = await computeJourneysCoverage(root, { thresholds: { use_case_pct: 62, journey_pct: 54, per_unit: { 'tm-x': { journey_pct: 60 } } } });
      expect(breach.breaches).toEqual([
        { scope: 'project', metric: 'use_case_pct', actual: 61.54, required: 62 },
        { scope: 'project', metric: 'journey_pct', actual: 53.85, required: 54 },
        { scope: 'unit:tm-x', metric: 'journey_pct', actual: 50, required: 60 },
      ]);
    });
  });

  describe('baseline ratchet', () => {
    it('no regression against its own baseline; regression after removing a tag; mode mismatch skips', async () => {
      const first = await computeJourneysCoverage(root);
      const baseline = buildBaseline(first, rawFigures(first));
      expect((await computeJourneysCoverage(root, { baseline, baselinePath: 'b.json' })).baseline).toEqual({ path: 'b.json', regressions: [], notes: [] });

      await fs.writeFile(path.join(root, 'components/api/src/handlers.ts'), 'export const payHandler = () => 1;\nexport const plainHandler = () => 2;\n', 'utf8');
      const after = await computeJourneysCoverage(root, { baseline });
      const scopes = after.baseline!.regressions.map((r) => `${r.scope}:${r.metric}`);
      expect(scopes).toEqual(['project:use_case_pct', 'project:journey_pct', 'unit:api:use_case_pct', 'unit:api:journey_pct']);

      const mismatch = await computeJourneysCoverage(root, { baseline, directOnly: true });
      expect(mismatch.baseline!.regressions).toEqual([]);
      expect(mismatch.baseline!.notes[0]).toContain('direct_only');
    });

    it('notes new and removed units without calling them regressions', async () => {
      const first = await computeJourneysCoverage(root);
      const baseline = buildBaseline(first, rawFigures(first));
      delete baseline.units['tm-x'];
      baseline.units['gone'] = { use_case_pct: 10, journey_pct: 10 };
      const report = await computeJourneysCoverage(root, { baseline });
      expect(report.baseline!.regressions).toEqual([]);
      expect(report.baseline!.notes).toEqual(['unit tm-x is new since the baseline (no comparison)', 'unit gone from the baseline is no longer present']);
    });

    it('rejects a malformed baseline file with the tool-error code', async () => {
      const file = path.join(root, 'bad-baseline.json');
      await fs.writeJson(file, { schema_version: 2 });
      await expect(readBaseline(file)).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
      await expect(readBaseline(path.join(root, 'missing.json'))).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
    });
  });

  it('an invalid journeys file is a tool error', async () => {
    await fs.writeFile(path.join(root, 'components/api/thonnas-journeys.json'), '{"journeys": [{"id": 1}]}', 'utf8');
    await expect(computeJourneysCoverage(root)).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
  });
});

describe('computeJourneysCoverage without a project unit', () => {
  it('files outside every unit form the unowned bucket, counted project-wide only', async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-coverage-nounit-')));
    try {
      await createCoverageFixture(root, { withProjectUnit: false });
      const report = await computeJourneysCoverage(root);
      const unowned = report.units.find((u) => u.key === '(unowned)')!;
      expect(unowned).toMatchObject({ kind: 'unowned', items: 2, use_case_linked: 1, journey_linked: 0 });
      expect(report.summary).toMatchObject({ items: 13, use_case_linked: 8, use_case_pct: 61.5, journey_linked: 6, journey_pct: 46.2 });
      expect(report.units.map((u) => u.key)).toEqual(['api', 'tm-x', '(unowned)']);
      const scoped = await computeJourneysCoverage(root, { componentKey: 'api' });
      expect(scoped.units.map((u) => u.key)).toEqual(['api', 'tm-x']);
    } finally {
      await fs.remove(root);
    }
  });
});

