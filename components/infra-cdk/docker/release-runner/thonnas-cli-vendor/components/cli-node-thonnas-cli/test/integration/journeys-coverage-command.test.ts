/**
 * `thonnas journeys coverage` integration tests (FEAT-015 Phase 3): real fixture tree, real command class, plus spawned
 * runs of the built binary for the true process exit codes (skipped when dist/ has not been built).
 * Expected numbers: phases/phase-3/fixture-cov-expectations.md
 */

import { JourneysCoverageCommand, JourneysCoverageCommandOptions } from '../../src/commands/journeys/coverage';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createCoverageFixture } from '../helpers/coverage-fixture';

jest.setTimeout(120000);

const DIST_BIN = path.resolve(__dirname, '../../dist/bin/thonnas.js');

describe('journeys coverage command', () => {
  let root: string;
  let originalCwd: string;

  beforeEach(async () => {
    process.exitCode = undefined;
    originalCwd = process.cwd();
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-coverage-cmd-')));
    await createCoverageFixture(root);
    process.chdir(root);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.remove(root);
    process.exitCode = undefined;
    jest.restoreAllMocks();
  });

  async function run(opts: JourneysCoverageCommandOptions = {}): Promise<{ stdout: string; exit: number }> {
    const lines: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    jest.spyOn(console, 'info').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    try {
      await new JourneysCoverageCommand({ projectRoot: root, ...opts }).execute();
    } finally {
      jest.restoreAllMocks();
    }
    return { stdout: lines.join('\n'), exit: (process.exitCode as number | undefined) ?? 0 };
  }

  it('--json prints the versioned report and exits 0 without thresholds', async () => {
    const { stdout, exit } = await run({ json: true });
    const report = JSON.parse(stdout);
    expect(exit).toBe(0);
    expect(report.schema_version).toBe(1);
    expect(report.summary).toMatchObject({ items: 13, use_case_pct: 61.5, journey_pct: 53.8 });
    expect(Object.keys(report)).toEqual(['schema_version', 'generated_at', 'mode', 'summary', 'units', 'thresholds', 'baseline', 'breaches']);
  });

  it('human output lists the project line, unit table, domains and top uncovered files', async () => {
    const { stdout, exit } = await run({});
    expect(exit).toBe(0);
    expect(stdout).toContain('Project-wide: use-case 61.5% (8/13), journey 53.8% (7/13)');
    expect(stdout).toContain('api');
    expect(stdout).toContain('order-management: 5 item(s), 80.0% journey-linked');
    expect(stdout).toContain('components/api/src/orders.ts');
    expect(stdout).toContain('components/api/src/native.go');
  });

  it('thresholds: pass exits 0, breach sets exit code 10, --waive forces 0', async () => {
    expect((await run({ json: true, thresholdUseCase: '61.5', thresholdJourney: '53.8' })).exit).toBe(0);
    const breach = await run({ json: true, thresholdUseCase: '62' });
    expect(breach.exit).toBe(10);
    expect(JSON.parse(breach.stdout).breaches).toEqual([{ scope: 'project', metric: 'use_case_pct', actual: 61.54, required: 62 }]);
    process.exitCode = undefined;
    expect((await run({ json: true, thresholdUseCase: '62', waive: true })).exit).toBe(0);
  });

  it('config thresholds apply and flags override them', async () => {
    await fs.writeJson(path.join(root, 'thonnas-coverage.json'), { thresholds: { use_case_pct: 99, per_unit: { 'tm-x': { journey_pct: 60 } } } });
    const failing = await run({ json: true });
    expect(failing.exit).toBe(10);
    expect(JSON.parse(failing.stdout).breaches.map((b: { scope: string }) => b.scope)).toEqual(['project', 'unit:tm-x']);
    process.exitCode = undefined;
    const overridden = await run({ json: true, thresholdUseCase: '10' });
    expect(JSON.parse(overridden.stdout).breaches.map((b: { scope: string }) => b.scope)).toEqual(['unit:tm-x']);
  });

  it('tool errors are thrown with exit code 11 (bad config, bad percentage, bad --top, bad baseline)', async () => {
    await fs.writeFile(path.join(root, 'thonnas-coverage.json'), '{ nope', 'utf8');
    await expect(run({ json: true })).rejects.toMatchObject({ exitCode: 11 });
    await fs.remove(path.join(root, 'thonnas-coverage.json'));
    await expect(run({ thresholdUseCase: '150' })).rejects.toMatchObject({ exitCode: 11 });
    await expect(run({ top: '0' })).rejects.toMatchObject({ exitCode: 11 });
    await expect(run({ baseline: 'does-not-exist.json' })).rejects.toMatchObject({ exitCode: 11 });
  });

  it('--write-baseline then --baseline: pass, then regression after a tag is removed (exit 10); restoring passes', async () => {
    const written = await run({ writeBaseline: true });
    expect(written.exit).toBe(0);
    const baselinePath = path.join(root, 'project', 'journeys-coverage.baseline.json');
    const baseline = await fs.readJson(baselinePath);
    expect(baseline).toMatchObject({ schema_version: 1, direct_only: false });
    expect(Object.keys(baseline.units)).toEqual(['api', 'project', 'tm-x']);

    expect((await run({ json: true, baseline: true })).exit).toBe(0);

    const handlers = path.join(root, 'components/api/src/handlers.ts');
    const original = await fs.readFile(handlers, 'utf8');
    await fs.writeFile(handlers, original.replace('// @usecase OrderPay@1.0.0\n', ''), 'utf8');
    const regression = await run({ json: true, baseline: true });
    expect(regression.exit).toBe(10);
    expect(JSON.parse(regression.stdout).baseline.regressions.length).toBeGreaterThan(0);
    process.exitCode = undefined;

    await fs.writeFile(handlers, original, 'utf8');
    expect((await run({ json: true, baseline: true })).exit).toBe(0);
  });

  it('--write-baseline with a scope flag is a tool error (a baseline describes the whole project)', async () => {
    await expect(run({ writeBaseline: true, component: 'api' })).rejects.toMatchObject({ exitCode: 11 });
    await expect(run({ thresholdUseCase: ' ' })).rejects.toMatchObject({ exitCode: 11 });
    await expect(run({ top: '2x' })).rejects.toMatchObject({ exitCode: 11 });
  });

  it('--direct-only, --top and scoping flags change the report as expected', async () => {
    const direct = JSON.parse((await run({ json: true, directOnly: true })).stdout);
    expect(direct.summary).toMatchObject({ use_case_pct: 46.2, journey_pct: 38.5 });
    const top = JSON.parse((await run({ json: true, top: '2' })).stdout);
    expect(top.summary.uncovered_files).toHaveLength(2);
    const scoped = JSON.parse((await run({ json: true, component: 'api' })).stdout);
    expect(scoped.units.map((u: { key: string }) => u.key)).toEqual(['api', 'tm-x']);
  });

  it('--quiet prints nothing on success', async () => {
    expect((await run({ quiet: true })).stdout).toBe('');
  });

  it('config exclude removes files from the denominator', async () => {
    await fs.writeJson(path.join(root, 'thonnas-coverage.json'), { exclude: ['scripts'] });
    const report = JSON.parse((await run({ json: true })).stdout);
    expect(report.summary.items).toBe(11);
    // the project unit still exists (root journeys file) but has no counted files left
    expect(report.units.map((u: { key: string }) => u.key)).toEqual(['api', 'project', 'tm-x']);
    expect(report.units.find((u: { key: string }) => u.key === 'project').items).toBe(0);
  });

  describe('spawned binary (real process exit codes)', () => {
    const spawned = fs.existsSync(DIST_BIN) ? it : it.skip;
    const exec = (args: string[]) => spawnSync('node', [DIST_BIN, 'journeys', 'coverage', ...args], { cwd: root, encoding: 'utf8' });

    spawned('exit 0 on pass, 10 on threshold breach, 0 with --waive, 11 on a bad config', async () => {
      const pass = exec(['--json']);
      expect(pass.status).toBe(0);
      expect(JSON.parse(pass.stdout).summary.items).toBe(13);
      expect(exec(['--json', '--threshold-use-case', '62']).status).toBe(10);
      expect(exec(['--json', '--threshold-use-case', '62', '--waive']).status).toBe(0);
      await fs.writeFile(path.join(root, 'thonnas-coverage.json'), '{ nope', 'utf8');
      const bad = exec(['--json']);
      expect(bad.status).toBe(11);
      expect(bad.stderr).toContain('Invalid JSON');
    });
  });
});

