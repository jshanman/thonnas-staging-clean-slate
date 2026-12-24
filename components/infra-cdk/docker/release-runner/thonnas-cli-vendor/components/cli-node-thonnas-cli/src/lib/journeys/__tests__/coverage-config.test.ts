import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  loadCoverageConfig,
  resolveExcludes,
  effectiveThresholds,
  parsePercentOption,
  COVERAGE_TOOL_ERROR_EXIT_CODE,
  DEFAULT_EXCLUDES,
} from '../coverage-config';

describe('coverage-config', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'coverage-config-'));
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  async function write(content: unknown, name = 'thonnas-coverage.json'): Promise<string> {
    const p = path.join(root, name);
    await fs.writeFile(p, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return p;
  }

  it('returns an empty config when the default file is absent', async () => {
    expect(await loadCoverageConfig(root)).toEqual({});
  });

  it('loads a valid config with exclude, thresholds and baseline', async () => {
    await write({ exclude: ['fixtures', '.gen.ts', 'a/*/b'], thresholds: { use_case_pct: 60, journey_pct: 40, per_unit: { api: { journey_pct: 50 } } }, baseline: 'b.json' });
    const config = await loadCoverageConfig(root);
    expect(config.thresholds?.per_unit?.api).toEqual({ journey_pct: 50 });
    expect(config.baseline).toBe('b.json');
  });

  it('invalid JSON, out-of-range thresholds and unknown keys are tool errors with the tool-error exit code', async () => {
    await write('{ not json');
    await expect(loadCoverageConfig(root)).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
    await write({ thresholds: { use_case_pct: 120 } });
    await expect(loadCoverageConfig(root)).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
    await write({ typo: true });
    await expect(loadCoverageConfig(root)).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
  });

  it('an explicit --config path that does not exist is a tool error', async () => {
    await expect(loadCoverageConfig(root, path.join(root, 'nope.json'))).rejects.toMatchObject({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE });
  });

  it('classifies exclude entries into dirs, suffixes and globs on top of the defaults', () => {
    const r = resolveExcludes(['fixtures', '.gen.ts', '_mock.go', 'src/*/legacy']);
    expect(r.dirs).toEqual([...DEFAULT_EXCLUDES.dirs, 'fixtures']);
    expect(r.suffixes).toEqual([...DEFAULT_EXCLUDES.suffixes, '.gen.ts', '_mock.go']);
    expect(r.globs).toEqual(['src/*/legacy']);
    expect(resolveExcludes(undefined)).toEqual({ dirs: DEFAULT_EXCLUDES.dirs, suffixes: DEFAULT_EXCLUDES.suffixes, globs: [] });
  });

  it('flags override config thresholds; per-unit thresholds come from the config', () => {
    const t = effectiveThresholds({ thresholds: { use_case_pct: 50, journey_pct: 30, per_unit: { api: { use_case_pct: 70 } } } }, { thresholdUseCase: 80 });
    expect(t).toEqual({ use_case_pct: 80, journey_pct: 30, per_unit: { api: { use_case_pct: 70 } } });
    expect(effectiveThresholds({}, {})).toEqual({ use_case_pct: undefined, journey_pct: undefined, per_unit: {} });
  });

  it('parsePercentOption accepts 0-100 and rejects the rest with the tool-error code', () => {
    expect(parsePercentOption('--x', undefined)).toBeUndefined();
    expect(parsePercentOption('--x', '0')).toBe(0);
    expect(parsePercentOption('--x', '62.5')).toBe(62.5);
    for (const bad of ['-1', '101', 'abc', 'NaN']) {
      expect(() => parsePercentOption('--x', bad)).toThrow(expect.objectContaining({ exitCode: COVERAGE_TOOL_ERROR_EXIT_CODE }));
    }
  });
});

