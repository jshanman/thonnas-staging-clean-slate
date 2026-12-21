/**
 * Golden of today's `thonnas doctor` output (FEAT-017 Phase 5, L-12, L-25).
 * Captured BEFORE doctor gained the global section; with no global libs and no manifest the built CLI must keep producing
 * exactly this (the additive `global` field is stripped here and asserted separately) and must create nothing in the global home.
 * Regenerate only on purpose:  UPDATE_DOCTOR_GOLDEN=1 npx jest test/integration/doctor-global-golden.test.ts
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const GOLDEN = path.join(__dirname, 'fixtures', 'doctor-project-golden.json');
const describeIfDist = fs.existsSync(DIST_BIN) ? describe : describe.skip;

// @intent Host versions and timings differ per machine; the structure, names, requirements and statuses must not
function normalizeVersions(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\d+\.\d+\.\d+(?:[-+][\w.]+)?/g, (match, offset: number, whole: string) => {
    const before = whole.slice(Math.max(0, offset - 3), offset);
    return /[>=<^~]/.test(before) ? match : '<version>';
  });
}

function normalizeJson(parsed: Record<string, any>): unknown {
  const { global: _global, ...existing } = parsed;
  return {
    ...existing,
    timestamp: '<time>',
    checks: (existing.checks as any[]).map((check) => ({
      ...check,
      current: check.current === undefined ? undefined : '<version>',
      durationMs: '<ms>',
    })),
  };
}

describeIfDist('Integration: doctor output golden (no global libs, no manifest)', () => {
  let tmp: string;
  let project: string;
  let globalHome: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-doctor-golden-'));
    project = path.join(tmp, 'project');
    globalHome = path.join(tmp, 'home');
    await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'golden-project', version: '1.0.0', thonnas: { package_type: 'project' } });
    await fs.outputJson(path.join(project, 'components', 'api', 'thonnas-package.json'), {
      name: '@thonnas/api',
      version: '2.0.0',
      engines: { node: '>=18.0.0' },
      thonnas: { package_type: 'component', component_type: 'api' },
    });
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  const run = (args: string[]) =>
    spawnSync('node', [DIST_BIN, ...args], {
      cwd: project,
      encoding: 'utf8',
      env: { ...process.env, THONNAS_GLOBAL_HOME: globalHome, THONNAS_SKIP_UPDATE_NOTIFIER: 'true' },
    });

  it('keeps producing exactly the captured JSON and text, and creates nothing in the global home', async () => {
    const json = run(['--json', 'doctor']);
    const parsed = JSON.parse(json.stdout);
    const text = run(['doctor']);

    const view = {
      json: normalizeJson(parsed),
      text: normalizeVersions(text.stdout).split('\n').map((line) => line.trimEnd()).filter(Boolean),
    };

    if (process.env.UPDATE_DOCTOR_GOLDEN === '1') {
      await fs.outputJson(GOLDEN, view, { spaces: 2 });
    }
    expect(await fs.readJson(GOLDEN)).toEqual(view);
    expect(parsed.global).toBeUndefined(); // no global state: no section
    expect(text.stdout).not.toMatch(/Global \(machine-wide\)/);
    expect(await fs.pathExists(globalHome)).toBe(false);
  }, 60000);
});

