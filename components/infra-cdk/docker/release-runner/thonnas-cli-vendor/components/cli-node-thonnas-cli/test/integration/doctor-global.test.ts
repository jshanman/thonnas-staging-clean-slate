/**
 * Integration: `thonnas doctor` Global section with the REAL built CLI, real rulesync and a temp global home
 * (FEAT-017 Phase 5, AC-7.1, AC-8.4, L-16). Walks: clean after a sync, missing/edited/stale warnings (exit 0), restored by
 * a sync, project-wins, removal, and a truncated manifest (the only failure).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { describeIfDist } from '../helpers/global-rulesync-runner';
import { realHomeSnapshot } from '../helpers/real-home-snapshot';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'global-lib', 'fx-rules');

async function addLib(root: string, key: string, files: Record<string, string>): Promise<void> {
  const lib = path.join(root, '.thonnas', 'libs', key);
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' } });
  for (const [rel, content] of Object.entries(files)) await fs.outputFile(path.join(lib, rel), content);
}

describeIfDist('Integration: doctor Global section (built CLI, real rulesync, temp home)', () => {
  let tmp: string;
  let project: string;
  let outside: string;
  let home: string;
  let realBefore: string;
  const at = (...p: string[]) => path.join(home, ...p);

  const run = (args: string[], cwd = project) => {
    const child = spawnSync('node', [DIST_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, THONNAS_GLOBAL_HOME: home, THONNAS_SKIP_UPDATE_NOTIFIER: 'true' },
    });
    let json: any;
    try {
      json = JSON.parse(child.stdout);
    } catch {
      const line = child.stdout.split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
      try {
        if (line) json = JSON.parse(line);
      } catch {
        json = undefined;
      }
    }
    return { status: child.status, stdout: child.stdout, stderr: child.stderr, json };
  };
  const doctor = (cwd = project) => run(['--json', 'doctor'], cwd);
  const sync = (cwd = project) => run(['--json', 'ai', 'sync'], cwd);
  const states = (result: { json: any }) =>
    Object.fromEntries((result.json.global?.outputs ?? []).map((o: { path: string; state: string }) => [o.path, o.state]));

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-doctor-global-int-'));
    project = path.join(tmp, 'project');
    outside = path.join(tmp, 'outside');
    home = path.join(tmp, 'home');
    await fs.ensureDir(outside);
    await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'p', version: '1.0.0', thonnas: { package_type: 'project' } });
    await fs.copy(FIXTURE, at('.thonnas', 'libs', 'fx-rules'));
    realBefore = await realHomeSnapshot();
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  it('reports installed libs that were never synced as unapplied (exit 0), then a clean state after a sync', async () => {
    const first = doctor();
    expect(first.status).toBe(0);
    expect(first.json.global.libs.map((l: { key: string }) => l.key)).toEqual(['fx-rules']);
    expect(first.json.global.manifest.status).toBe('none');
    expect(Object.values(states(first)).every((s) => s === 'unapplied')).toBe(true);
    expect(first.json.global.outOfDate.checked).toBe(true);
    expect(first.json.global.hints.join('\n')).toMatch(/thonnas ai sync/);
    expect(await fs.pathExists(at('.thonnas', 'tmp'))).toBe(false); // the check leaves nothing behind
    expect(await fs.pathExists(at('.claude'))).toBe(false); // doctor never writes outputs

    expect(sync().status).toBe(0);
    const clean = doctor();

    expect(clean.status).toBe(0);
    expect(Object.values(states(clean)).length).toBeGreaterThanOrEqual(8);
    expect(Object.values(states(clean)).every((s) => s === 'ok')).toBe(true);
    expect(clean.json.global.outOfDate.files).toEqual([]);
    expect(run(['doctor']).stdout).toMatch(/all global outputs match/);
    expect(await realHomeSnapshot()).toBe(realBefore);
  }, 180000);

  it('warns (exit 0) about a missing, an edited and a stale output; ai sync restores them; a second sync changes nothing', async () => {
    sync();
    await fs.remove(at('.claude', 'commands', 'fx-plan.md'));
    await fs.appendFile(at('.cursor', 'agents', 'fx-agent.md'), '\nmy own edit\n');
    const rule = path.join(at('.thonnas', 'libs', 'fx-rules', '.rulesync', 'rules', 'style.md'));
    await fs.appendFile(rule, '\nA new line in the lib source.\n');

    const warned = doctor();

    expect(warned.status).toBe(0);
    const s = states(warned);
    expect(s['.claude/commands/fx-plan.md']).toBe('missing');
    expect(s['.cursor/agents/fx-agent.md']).toBe('edited');
    expect(Object.values(s)).toContain('stale');
    expect(warned.json.summary.status).toBe('pass'); // warnings never fail doctor
    expect(warned.json.global.hints.join('\n')).toMatch(/thonnas ai sync/);
    const text = run(['doctor']);
    expect(text.stdout).toMatch(/fx-plan\.md: missing/);
    expect(text.status).toBe(0);

    expect(sync().status).toBe(0);
    const restored = doctor();
    expect(Object.values(states(restored)).every((state) => state === 'ok')).toBe(true);
    expect(restored.json.global.backups.length).toBeGreaterThan(0); // the edited file was backed up before replacing it
    const again = sync();
    expect(again.json.global.files.every((f: { action: string }) => f.action === 'unchanged')).toBe(true);
    expect(again.json.global.backups).toEqual([]);
  }, 240000);

  it('inside a project that has its own copy of a lib the global copy is not reported missing; outside it is unapplied', async () => {
    await fs.remove(at('.thonnas', 'libs', 'fx-rules'));
    await addLib(home, 'dup', { '.rulesync/commands/dup-global.md': '---\ndescription: Dup global\n---\n\nglobal copy\n' });
    await addLib(project, 'dup', { '.rulesync/commands/dup-cmd.md': '---\ndescription: Dup\n---\n\nproject copy\n' });
    sync(); // project wins: the global copy is not applied

    const inside = doctor();
    const outsideRun = doctor(outside);

    expect(inside.status).toBe(0);
    expect(inside.json.global?.outputs ?? []).toEqual([]);
    expect(outsideRun.status).toBe(0);
    expect(states(outsideRun)['.claude/commands/dup-global.md']).toBe('unapplied');
  }, 180000);

  it('after lib remove -g the lib and its outputs are gone and the section disappears', async () => {
    sync();
    expect(run(['lib', 'remove', 'fx-rules', '-g'], outside).status).toBe(0);

    const result = doctor();

    expect(result.status).toBe(0);
    expect(result.json.global).toBeUndefined();
    expect(await fs.pathExists(at('.claude', 'commands', 'fx-plan.md'))).toBe(false);
  }, 180000);

  it('a truncated manifest is the only failure: exit 1, summary fail, libs still listed', async () => {
    sync();
    await fs.writeFile(at('.thonnas', 'global-sync-manifest.json'), '{ "version": 1, "outputs": [');

    const result = doctor();

    expect(result.status).toBe(1);
    expect(result.json.summary.status).toBe('fail');
    expect(result.json.global.failed).toBe(true);
    expect(result.json.global.manifest.status).toBe('untrusted');
    expect(result.json.global.libs.length).toBe(1);
    expect(await realHomeSnapshot()).toBe(realBefore);
  }, 120000);

  it('--components scopes the run to project packages: no global section', async () => {
    const result = run(['--json', 'doctor', '--components', 'nothing']);
    expect(result.json.global).toBeUndefined();
  }, 60000);
});

