/**
 * Integration: `thonnas ai sync` project pass plus the machine-wide pass, with the REAL built CLI and rulesync,
 * run twice (FEAT-017 Phase 4, L-16): the second run must change nothing and delete nothing.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { describeIfDist } from '../helpers/global-rulesync-runner';
import { filesUnder, realHomeSnapshot } from '../helpers/real-home-snapshot';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'global-lib', 'fx-rules');

async function write(file: string, content: string): Promise<void> {
  await fs.outputFile(file, content);
}

async function addLib(root: string, key: string, files: Record<string, string>): Promise<void> {
  const lib = path.join(root, '.thonnas', 'libs', key);
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' } });
  for (const [rel, content] of Object.entries(files)) await write(path.join(lib, rel), content);
}

describeIfDist('Integration: ai sync project plus global pass (built CLI, real rulesync, temp home)', () => {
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
    const line = child.stdout.split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
    try {
      if (line) json = JSON.parse(line);
    } catch {
      json = undefined; // text mode prints a non-JSON data line
    }
    return { status: child.status, stdout: child.stdout, stderr: child.stderr, json };
  };
  const sync = (...extra: string[]) => run(['--json', 'ai', 'sync', ...extra]);

  const hashes = async (dir: string, skip: string[] = ['.thonnas']) => {
    const out: Record<string, string> = {};
    for (const file of await filesUnder(dir, skip)) // the AGENTS.md `Generated:` timestamp legitimately changes on every run
      out[path.relative(dir, file)] = (await fs.readFile(file, 'utf8')).replace(/^Generated: .*$/m, 'Generated: <time>');
    return out;
  };

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-sync-global-'));
    project = path.join(tmp, 'project');
    outside = path.join(tmp, 'outside');
    home = path.join(tmp, 'home');
    await fs.ensureDir(outside);
    await fs.outputJson(path.join(project, 'thonnas-package.json'), { name: 'p', version: '1.0.0', thonnas: { package_type: 'project' } });
    await write(path.join(project, '.rulesync', 'commands', 'project-cmd.md'), '---\ndescription: Project command\n---\n\nproject\n');
    // the project has its own copy of "dup"; the machine-wide copy must lose inside this project
    await addLib(project, 'dup', { '.rulesync/commands/dup-cmd.md': '---\ndescription: Dup\n---\n\nproject copy\n' });
    await fs.copy(FIXTURE, at('.thonnas', 'libs', 'fx-rules'));
    await addLib(home, 'dup', { '.rulesync/commands/dup-global.md': '---\ndescription: Dup global\n---\n\nglobal copy\n' });
    realBefore = await realHomeSnapshot();
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  it('applies the project and the machine-wide libs, skips the shared key, and a second run changes and deletes nothing', async () => {
    const first = sync();

    expect(first.status).toBe(0);
    expect(first.json).toMatchObject({ ok: true, passes: { project: { status: 'ok' }, global: { status: 'ok' } } });
    expect(first.json.projectRoot).toBeTruthy();
    expect(first.json.global.files.length).toBeGreaterThanOrEqual(10);
    expect(first.json.global.excludedLibs).toEqual([{ key: 'dup', reason: 'project-copy-wins' }]);
    expect(await fs.pathExists(at('.claude', 'commands', 'fx-plan.md'))).toBe(true);
    expect(await fs.pathExists(at('.cursor', 'agents', 'fx-agent.md'))).toBe(true);
    expect(await fs.pathExists(at('.claude', 'commands', 'dup-global.md'))).toBe(false); // project copy wins
    expect(await fs.pathExists(path.join(project, '.cursor', 'commands', 'dup-cmd.md'))).toBe(true);
    const text = run(['ai', 'sync']);
    expect(text.stdout).toMatch(/Skipped machine-wide lib "dup"/);
    expect(text.stdout).not.toMatch(/Also applied/); // the second run wrote nothing new

    const homeBefore = await hashes(home);
    const projectBefore = await hashes(project, ['.thonnas']);
    const second = sync();

    expect(second.status).toBe(0);
    expect(second.json.global.files.every((f: { action: string }) => f.action === 'unchanged')).toBe(true);
    expect(second.json.global.backups).toEqual([]);
    expect(second.json.global.cleaned).toEqual([]);
    expect(await hashes(home)).toEqual(homeBefore);
    expect(await hashes(project, ['.thonnas'])).toEqual(projectBefore);
    expect(await realHomeSnapshot()).toBe(realBefore);
  }, 120000);

  it('the first run prints the one-line home notice and --quiet suppresses it', async () => {
    const first = run(['ai', 'sync']);
    expect(first.stdout).toMatch(/Also applied machine-wide libs to your home directory/);
    await fs.remove(at('.claude'));
    await fs.remove(at('.cursor'));
    await fs.remove(at('.thonnas', 'global-sync-manifest.json'));
    const quiet = run(['--quiet', 'ai', 'sync']);
    expect(quiet.stdout).not.toMatch(/Also applied/);
  }, 120000);

  it('outside any project only the global pass runs and applies the lib the project would have won', async () => {
    const result = sync();
    expect(result.json.global.excludedLibs).toHaveLength(1);

    const outsideRun = run(['--json', 'ai', 'sync'], outside);

    expect(outsideRun.status).toBe(0);
    expect(outsideRun.json).toMatchObject({ ok: true, projectRoot: null, targets: [], passes: { project: { status: 'skipped', reason: 'not inside a thonnas project' } } });
    expect(await fs.pathExists(at('.claude', 'commands', 'dup-global.md'))).toBe(true);
    expect(await fs.pathExists(path.join(outside, 'AGENTS.md'))).toBe(false); // no project pass in a random directory

    // back inside the project the global copy is skipped again but its outputs are NOT deleted
    const again = sync();
    expect(again.json.global.cleaned).toEqual([]);
    expect(await fs.pathExists(at('.claude', 'commands', 'dup-global.md'))).toBe(true);
  }, 120000);

  it('outside a project with nothing machine-wide: exit 0, nothing to sync, nothing created', async () => {
    await fs.remove(at('.thonnas'));
    const result = run(['ai', 'sync'], outside);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Nothing to sync.*thonnas install <lib> -g/s);
    expect(await fs.pathExists(path.join(outside, 'AGENTS.md'))).toBe(false);
    expect(await fs.pathExists(at('.thonnas'))).toBe(false);
  }, 60000);

  it('--no-global leaves the machine-wide files untouched; --global-only skips the project', async () => {
    const noGlobal = sync('--no-global');
    expect(noGlobal.json.passes).toMatchObject({ project: { status: 'ok' }, global: { status: 'skipped', reason: '--no-global' } });
    expect(await fs.pathExists(at('.claude'))).toBe(false);

    const projectFiles = await hashes(project, ['.thonnas']);
    const only = sync('--global-only');
    expect(only.json.passes).toMatchObject({ project: { status: 'skipped', reason: '--global-only' }, global: { status: 'ok' } });
    expect(only.json.projectRoot).toBeNull();
    expect(await hashes(project, ['.thonnas'])).toEqual(projectFiles);
    expect(await fs.pathExists(at('.claude', 'commands', 'fx-plan.md'))).toBe(true);
  }, 120000);

  it('both flags together are a usage error (exit 2) and nothing is written', async () => {
    const result = run(['ai', 'sync', '--no-global', '--global-only']);
    expect(result.status).toBe(2);
    expect(await fs.pathExists(at('.claude'))).toBe(false);
    expect(await fs.pathExists(path.join(project, 'AGENTS.md'))).toBe(false);
  }, 60000);

  it('--dry-run writes nothing and --check fails until the machine-wide output is current', async () => {
    const dry = sync('--dry-run');
    expect(dry.status).toBe(0);
    expect(dry.json.global.status).toBe('dry-run');
    expect(await fs.pathExists(at('.claude'))).toBe(false);
    expect(await fs.pathExists(at('.thonnas', 'global-sync-manifest.json'))).toBe(false);

    const stale = sync('--check');
    expect(stale.status).toBe(1);
    expect(stale.json.ok).toBe(false);

    sync();
    const current = sync('--check');
    expect(current.json.global.hasDiff).toBe(false);
  }, 120000);

  it('--targets applies to both passes; the global pass keeps only claudecode and cursor', async () => {
    const result = sync('--targets', 'agentsmd,cursor');
    expect(result.json.targets).toEqual(['agentsmd', 'cursor']);
    expect(result.json.global.targets).toEqual(['cursor']);
    expect(await fs.pathExists(at('.cursor', 'commands', 'fx-plan.md'))).toBe(true);
    expect(await fs.pathExists(at('.claude'))).toBe(false);

    const none = sync('--targets', 'agentsmd');
    expect(none.status).toBe(0);
    expect(none.json.passes.global.reason).toMatch(/no global-capable target/);
  }, 120000);

  it('the preference ai.global.enabled=false turns the global pass off and --global-only overrides it', async () => {
    run(['pref', 'set', 'ai.global.enabled', 'false', '-g']);
    expect(await fs.readJson(at('.thonnas', 'preferences', 'thonnas-cli.json'))).toEqual({ ai: { global: { enabled: false } } });

    expect(sync().json.passes.global.reason).toMatch(/ai\.global\.enabled/);
    expect(await fs.pathExists(at('.claude'))).toBe(false);
    expect(sync('--global-only').json.passes.global.status).toBe('ok');
  }, 120000);

  it('with no machine-wide libs the project output is the same and nothing appears in the global root', async () => {
    await fs.remove(at('.thonnas'));
    const result = sync();
    expect(result.json.passes.global.status).toBe('skipped');
    expect(await fs.pathExists(at('.thonnas'))).toBe(false);
    expect(await fs.pathExists(at('.claude'))).toBe(false);
    expect(await fs.pathExists(at('.cursor'))).toBe(false);
  }, 60000);
});

