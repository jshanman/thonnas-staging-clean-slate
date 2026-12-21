/**
 * runGlobalSync with a fake rulesync (FEAT-017 Phase 3): lock, manifest, backup, cleanup, idempotence, safety.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { LockManager } from '../../lock-manager';
import { LockExistsError } from '../../errors';
import {
  getGlobalBackupsDir,
  GlobalSyncRefusedError,
  pruneGlobalBackups,
  readGlobalSyncManifest,
  runGlobalSync,
  sha256File,
  writeGlobalSyncManifest,
} from '../global-sync';
import { fakeRulesync } from './helpers/fake-rulesync';

describe('runGlobalSync', () => {
  let tmp: string;
  let home: string;
  let savedGlobalHome: string | undefined;
  let savedHomeDir: string | undefined;
  let hadHomeDir: boolean;

  async function addLib(key: string, files: Record<string, string>): Promise<void> {
    const lib = path.join(home, '.thonnas', 'libs', key);
    await fs.outputJson(path.join(lib, 'thonnas-package.json'), {
      name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
    });
    for (const [rel, content] of Object.entries(files)) await fs.outputFile(path.join(lib, rel), content);
  }
  const at = (...p: string[]) => path.join(home, ...p);
  const baseLib = {
    '.rulesync/rules/style.md': '---\ndescription: s\n---\n\n# style v1\n',
    '.rulesync/commands/plan.md': 'plan v1',
    '.rulesync/skills/helper/SKILL.md': 'skill v1',
    '.rulesync/agents/planner.md': 'agent v1',
  };
  const sync = (extra: Record<string, unknown> = {}, rs = fakeRulesync()) =>
    runGlobalSync({ rulesyncGenerate: rs.generate as any, quiet: true, ...extra } as any);

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-sync-'));
    home = path.join(tmp, 'home');
    await fs.ensureDir(home);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = home;
    hadHomeDir = Object.prototype.hasOwnProperty.call(process.env, 'HOME_DIR');
    savedHomeDir = process.env.HOME_DIR;
    delete process.env.HOME_DIR;
    LockManager.clearLockFilePathOverride();
    (LockManager as any).currentLock = null;
    (LockManager as any).activeLockPath = null;
  });

  afterEach(async () => {
    await LockManager.releaseLock();
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    if (hadHomeDir) process.env.HOME_DIR = savedHomeDir;
    else delete process.env.HOME_DIR;
    await fs.remove(tmp);
  });

  it('rulesync only ever writes a scratch directory, never the real home', async () => {
    await addLib('sdk', baseLib);
    const homes: string[] = [];
    const rs = fakeRulesync({ onWrite: () => { homes.push(process.env.HOME_DIR as string); } });

    await sync({}, rs);

    expect(homes.length).toBeGreaterThan(0);
    for (const dir of homes) {
      expect(dir).not.toBe(path.resolve(home));
      expect(dir.startsWith(path.join(path.resolve(home), '.thonnas', 'tmp'))).toBe(true);
    }
    expect(await fs.pathExists(path.join(home, '.thonnas', 'tmp', path.basename(homes[0])))).toBe(false); // scratch removed
  });

  it('first sync writes the files and a complete manifest with hashes, sources and home-relative paths', async () => {
    await addLib('sdk', baseLib);

    const result = await sync();

    expect(result.status).toBe('complete');
    expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('plan v1');
    expect(await fs.readFile(at('.cursor', 'agents', 'planner.md'), 'utf8')).toBe('agent v1');
    expect(result.files.every((f) => f.action === 'create')).toBe(true);
    expect(result.backups).toEqual([]);

    const { manifest } = await readGlobalSyncManifest(home);
    expect(manifest?.status).toBe('complete');
    expect(manifest?.libs).toEqual([{ key: 'sdk', version: '1.0.0' }]);
    const plan = manifest!.outputs.find((o) => o.path === '.claude/commands/plan.md')!;
    expect(plan).toMatchObject({ kind: 'file', sourceLib: 'sdk', sha256: await sha256File(at('.claude', 'commands', 'plan.md')) });
    expect(manifest!.outputs.every((o) => !path.isAbsolute(o.path) && !o.path.includes('\\'))).toBe(true);
    expect(await fs.pathExists(path.join(home, '.thonnas', '.lock'))).toBe(false);
  });

  it('writes an incomplete manifest listing the planned paths BEFORE the first file is written', async () => {
    await addLib('sdk', baseLib);
    let seen: any;

    await sync({
      onBeforeInstall: async () => {
        seen = (await readGlobalSyncManifest(home)).manifest;
      },
    });

    expect(seen.status).toBe('incomplete');
    const planned = seen.outputs.find((o: any) => o.path === '.claude/commands/plan.md');
    expect(planned).toBeDefined();
    expect(planned.sha256).toBeUndefined();
  });

  it('backs up an existing user file with its bytes before rulesync replaces it', async () => {
    await addLib('sdk', baseLib);
    await fs.outputFile(at('.claude', 'commands', 'plan.md'), 'MY OWN COMMAND');

    const result = await sync();

    expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('plan v1');
    const entry = result.backups.find((b) => b.path === '.claude/commands/plan.md')!;
    expect(await fs.readFile(entry.backup!, 'utf8')).toBe('MY OWN COMMAND');
    expect(entry.backup!.startsWith(getGlobalBackupsDir(home))).toBe(true);
    const { manifest } = await readGlobalSyncManifest(home);
    expect(manifest!.outputs.find((o) => o.path === '.claude/commands/plan.md')!.backup).toMatch(/^\.thonnas\/backups\/\d{8}T\d{9}-\d+\/\.claude\/commands\/plan\.md$/);
  });

  it('keeps two same-named files distinct in the backup (SKILL.md)', async () => {
    await addLib('sdk', baseLib);
    await fs.outputFile(at('.claude', 'skills', 'helper', 'SKILL.md'), 'claude skill');
    await fs.outputFile(at('.cursor', 'skills', 'helper', 'SKILL.md'), 'cursor skill');

    const result = await sync();

    const byPath = Object.fromEntries(result.backups.map((b) => [b.path, b.backup!]));
    expect(await fs.readFile(byPath['.claude/skills/helper/SKILL.md'], 'utf8')).toBe('claude skill');
    expect(await fs.readFile(byPath['.cursor/skills/helper/SKILL.md'], 'utf8')).toBe('cursor skill');
  });

  it('second sync with unchanged inputs makes no backups and only lastRun changes (idempotent)', async () => {
    await addLib('sdk', baseLib);
    await sync();
    const first = (await readGlobalSyncManifest(home)).manifest!;
    const before = await fs.readFile(at('.claude', 'rules', 'sdk--style.md'));
    const mtime = (await fs.stat(at('.claude', 'rules', 'sdk--style.md'))).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 20));

    const result = await sync();

    expect(result.files.every((f) => f.action === 'unchanged')).toBe(true);
    expect(result.backups).toEqual([]);
    expect(result.backupDir).toBeUndefined();
    expect(await fs.readFile(at('.claude', 'rules', 'sdk--style.md'))).toEqual(before);
    expect((await fs.stat(at('.claude', 'rules', 'sdk--style.md'))).mtimeMs).toBe(mtime);
    const second = (await readGlobalSyncManifest(home)).manifest!;
    expect({ ...second, lastRun: 'x' }).toEqual({ ...first, lastRun: 'x' });
    expect(await fs.pathExists(getGlobalBackupsDir(home))).toBe(false);
  });

  it('backs up and then overwrites a file the user edited since the last sync', async () => {
    await addLib('sdk', baseLib);
    await sync();
    await fs.writeFile(at('.claude', 'commands', 'plan.md'), 'edited by me');

    const result = await sync();

    expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('plan v1');
    const entry = result.backups.find((b) => b.path === '.claude/commands/plan.md')!;
    expect(await fs.readFile(entry.backup!, 'utf8')).toBe('edited by me');
  });

  describe('cleanup of removed libs', () => {
    it('deletes owned, unedited outputs and prunes the empty directories below the output dir', async () => {
      await addLib('sdk', baseLib);
      await addLib('other', { '.rulesync/commands/keep.md': 'keep' });
      await sync();
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));

      const result = await sync();

      expect(result.cleaned.sort()).toEqual(expect.arrayContaining(['.claude/commands/plan.md', '.claude/skills/helper/SKILL.md', '.cursor/agents/planner.md']));
      expect(await fs.pathExists(at('.claude', 'commands', 'plan.md'))).toBe(false);
      expect(await fs.pathExists(at('.claude', 'skills', 'helper'))).toBe(false); // emptied directory pruned
      expect(await fs.pathExists(at('.claude', 'skills'))).toBe(true); // the output directory itself stays
      expect(await fs.readFile(at('.claude', 'commands', 'keep.md'), 'utf8')).toBe('keep');
      const { manifest } = await readGlobalSyncManifest(home);
      expect(manifest!.outputs.map((o) => o.path)).not.toContain('.claude/commands/plan.md');
    });

    it('keeps a removed output the user edited, warns, and drops it from the manifest', async () => {
      await addLib('sdk', baseLib);
      await sync();
      await fs.writeFile(at('.claude', 'commands', 'plan.md'), 'my edits');
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));

      const result = await sync();

      expect(result.keptEdited).toContain('.claude/commands/plan.md');
      expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('my edits');
      expect(result.warnings.some((w) => w.includes('changed since the sync wrote it'))).toBe(true);
      expect(await fs.pathExists(at('.cursor', 'commands', 'plan.md'))).toBe(false);
      const { manifest } = await readGlobalSyncManifest(home);
      expect(manifest!.outputs.map((o) => o.path)).not.toContain('.claude/commands/plan.md');
    });

    it('refuses hostile manifest entries and deletes nothing outside the output directories', async () => {
      await addLib('sdk', baseLib);
      await sync();
      const victim = path.join(tmp, 'victim.txt');
      await fs.writeFile(victim, 'precious');
      await fs.outputFile(at('.codex', 'x.md'), 'other tool');
      const { manifest } = await readGlobalSyncManifest(home);
      const hash = await sha256File(victim);
      manifest!.outputs.push(
        { path: '../victim.txt', kind: 'file', sha256: hash },
        { path: victim, kind: 'file', sha256: hash },
        { path: '.codex/x.md', kind: 'file', sha256: await sha256File(at('.codex', 'x.md')) },
        { path: '.claude/CLAUDE.md', kind: 'file', sha256: 'abc' },
      );
      await writeGlobalSyncManifest(home, manifest!);
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));

      const result = await sync();

      expect(await fs.readFile(victim, 'utf8')).toBe('precious');
      expect(await fs.pathExists(at('.codex', 'x.md'))).toBe(true);
      expect(result.warnings.filter((w) => w.startsWith('Not cleaning')).length).toBe(4);
    });
  });

  it('treats a corrupt manifest as untrusted: backs up existing files and cleans nothing', async () => {
    await addLib('sdk', baseLib);
    await fs.outputFile(path.join(home, '.thonnas', 'global-sync-manifest.json'), '{ not json');
    await fs.outputFile(at('.claude', 'commands', 'plan.md'), 'MINE');
    await fs.outputFile(at('.claude', 'commands', 'old.md'), 'older');

    const result = await sync();

    expect(result.warnings.some((w) => w.includes('Ignoring the global sync manifest'))).toBe(true);
    expect(await fs.readFile(result.backups.find((b) => b.path === '.claude/commands/plan.md')!.backup!, 'utf8')).toBe('MINE');
    expect(await fs.readFile(at('.claude', 'commands', 'old.md'), 'utf8')).toBe('older');
  });

  describe('failure and recovery', () => {
    it('leaves an incomplete manifest and the backups, and releases the lock, when the write fails', async () => {
      await addLib('sdk', baseLib);
      await fs.outputFile(at('.claude', 'commands', 'plan.md'), 'MINE');

      await expect(sync({ onBeforeInstall: () => { throw new Error('disk full'); } })).rejects.toThrow('disk full');

      // the failed sync changed nothing the user owns
      expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('MINE');

      const { manifest } = await readGlobalSyncManifest(home);
      expect(manifest!.status).toBe('incomplete');
      const runs = await fs.readdir(getGlobalBackupsDir(home));
      expect(runs).toHaveLength(1);
      expect(await fs.readFile(path.join(getGlobalBackupsDir(home), runs[0], '.claude', 'commands', 'plan.md'), 'utf8')).toBe('MINE');
      expect(LockManager.hasLock()).toBe(false);
      expect(await fs.pathExists(path.join(home, '.thonnas', '.lock'))).toBe(false);
      expect(process.env.HOME_DIR).toBeUndefined();
    });

    it('the next run after an incomplete manifest treats unconfirmed paths as not owned, backs them up and completes', async () => {
      await addLib('sdk', baseLib);
      await expect(sync({ onBeforeInstall: () => { throw new Error('crash'); } })).rejects.toThrow('crash');
      // a file got written before the crash but never recorded with a hash
      await fs.outputFile(at('.claude', 'commands', 'plan.md'), 'half written');

      const result = await sync();

      expect(result.status).toBe('complete');
      expect(await fs.readFile(result.backups.find((b) => b.path === '.claude/commands/plan.md')!.backup!, 'utf8')).toBe('half written');
      expect((await readGlobalSyncManifest(home)).manifest!.status).toBe('complete');
    });
  });

  describe('lock', () => {
    it('fails with the holder when another process holds the global lock', async () => {
      await addLib('sdk', baseLib);
      await fs.outputJson(path.join(home, '.thonnas', '.lock'), { pid: process.pid, command: 'other', started_at: new Date().toISOString() });

      const rs = fakeRulesync();

      await expect(sync({ lockWaitMs: 0 }, rs)).rejects.toThrow(LockExistsError);

      expect(await fs.pathExists(at('.claude'))).toBe(false);
      // the lock comes before the manifest is read and before anything is planned or rendered
      expect(rs.generate).not.toHaveBeenCalled();
    });

    it('holdsLock neither acquires nor releases (no self-deadlock for lib remove -g)', async () => {
      await addLib('sdk', baseLib);
      await LockManager.acquireLock('lib:remove -g', 'tx', { root: home });

      const result = await sync({ holdsLock: true });

      expect(result.status).toBe('complete');
      expect(LockManager.hasLock()).toBe(true);
      expect(await fs.pathExists(path.join(home, '.thonnas', '.lock'))).toBe(true);
    });
  });

  describe('path safety', () => {
    it('refuses to run when a symlink sits at a target file path, and writes nothing', async () => {
      await addLib('sdk', baseLib);
      const outside = path.join(tmp, 'outside.md');
      await fs.writeFile(outside, 'outside');
      await fs.ensureDir(at('.claude', 'commands'));
      try {
        await fs.symlink(outside, at('.claude', 'commands', 'plan.md'), 'file');
      } catch {
        // Windows without symlink privilege: a directory junction is also a link at the target path
        const outsideDir = path.join(tmp, 'outside-dir');
        await fs.ensureDir(outsideDir);
        await fs.symlink(outsideDir, at('.claude', 'commands', 'plan.md'), 'junction');
      }
      await expect(sync()).rejects.toThrow(GlobalSyncRefusedError);

      expect(await fs.readFile(outside, 'utf8')).toBe('outside');
      expect(await fs.pathExists(path.join(tmp, 'outside-dir', 'x'))).toBe(false);
      expect(await fs.pathExists(path.join(home, '.thonnas', 'global-sync-manifest.json'))).toBe(false);
      expect(await fs.pathExists(at('.claude', 'rules'))).toBe(false); // nothing else was installed either
      expect(LockManager.hasLock()).toBe(false);
      const scratchDir = path.join(home, '.thonnas', 'tmp');
      expect((await fs.pathExists(scratchDir)) ? await fs.readdir(scratchDir) : []).toEqual([]);
    });

    it('accepts a symlinked allowed directory (dotfiles setups)', async () => {
      await addLib('sdk', baseLib);
      const dotfiles = path.join(tmp, 'dotfiles-commands');
      await fs.ensureDir(dotfiles);
      await fs.ensureDir(at('.claude'));
      try {
        await fs.symlink(dotfiles, at('.claude', 'commands'), 'junction');
      } catch {
        return;
      }

      const result = await sync();

      expect(result.status).toBe('complete');
      expect(await fs.readFile(path.join(dotfiles, 'plan.md'), 'utf8')).toBe('plan v1');
    });
  });

  it('refuses to run when a directory sits at a target file path, and writes nothing', async () => {
    await addLib('sdk', baseLib);
    await fs.ensureDir(at('.claude', 'commands', 'plan.md'));

    await expect(sync()).rejects.toThrow(/not a regular file/);

    expect(await fs.pathExists(at('.claude', 'rules'))).toBe(false);
    expect(await fs.pathExists(path.join(home, '.thonnas', 'global-sync-manifest.json'))).toBe(false);
  });

  describe('excludeLibKeys (project copy wins)', () => {
    it('skips the excluded lib but leaves its earlier global outputs and manifest entries untouched', async () => {
      await addLib('sdk', baseLib);
      await addLib('keep', { '.rulesync/commands/keep.md': 'keep v1' });
      await sync();
      const before = (await readGlobalSyncManifest(home)).manifest!;
      await fs.outputFile(path.join(home, '.thonnas', 'libs', 'sdk', '.rulesync', 'commands', 'plan.md'), 'plan v2 (not applied)');

      const result = await sync({ excludeLibKeys: ['sdk'] });

      expect(result.excludedLibs).toEqual([{ key: 'sdk', reason: 'project-copy-wins' }]);
      expect(result.cleaned).toEqual([]);
      expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('plan v1'); // not updated, not deleted
      const after = (await readGlobalSyncManifest(home)).manifest!;
      expect(after.outputs.map((o) => o.path)).toEqual(before.outputs.map((o) => o.path));
      expect(after.outputs.find((o) => o.path === '.claude/commands/plan.md')).toEqual(before.outputs.find((o) => o.path === '.claude/commands/plan.md'));

      // from another directory (no exclusion) the lib is applied again
      await sync();
      expect(await fs.readFile(at('.claude', 'commands', 'plan.md'), 'utf8')).toBe('plan v2 (not applied)');
    });

    it('dry-run and check do not report retained outputs as cleanup', async () => {
      await addLib('sdk', baseLib);
      await sync();

      const dry = await sync({ excludeLibKeys: ['sdk'], dryRun: true });

      expect(dry.wouldClean).toEqual([]);
    });
  });

  describe('cleanupOnly (after lib remove -g)', () => {
    it('cleans the removed lib, refreshes recorded outputs, and never creates files for libs that were not applied', async () => {
      await addLib('sdk', baseLib);
      await addLib('keep', { '.rulesync/commands/keep.md': 'keep v1' });
      await sync();
      // a lib installed after the last sync, and new content for an already-applied lib
      await addLib('fresh', { '.rulesync/commands/fresh.md': 'fresh' });
      await fs.outputFile(path.join(home, '.thonnas', 'libs', 'keep', '.rulesync', 'commands', 'keep.md'), 'keep v2');
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));

      const result = await sync({ cleanupOnly: true });

      expect(result.cleaned).toEqual(expect.arrayContaining(['.claude/commands/plan.md', '.cursor/agents/planner.md']));
      expect(await fs.pathExists(at('.claude', 'commands', 'plan.md'))).toBe(false);
      expect(await fs.readFile(at('.claude', 'commands', 'keep.md'), 'utf8')).toBe('keep v2');
      expect(await fs.pathExists(at('.claude', 'commands', 'fresh.md'))).toBe(false);
      expect(result.warnings.some((w) => w.includes('not applied; run `thonnas ai sync`'))).toBe(true);
      const { manifest } = await readGlobalSyncManifest(home);
      expect(manifest!.libs).toEqual([{ key: 'keep', version: '1.0.0' }]);
      expect(manifest!.outputs.some((o) => o.path.endsWith('fresh.md'))).toBe(false);

      // a later full sync applies the new lib
      await sync();
      expect(await fs.readFile(at('.claude', 'commands', 'fresh.md'), 'utf8')).toBe('fresh');
    });
  });

  describe('dry-run and check', () => {
    it('dry-run writes nothing (no files, manifest, lock or backups) and previews backups and cleanup', async () => {
      await addLib('sdk', baseLib);
      await sync();
      await fs.writeFile(at('.claude', 'commands', 'plan.md'), 'edited');
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));
      await addLib('other', { '.rulesync/commands/new.md': 'new' });
      const manifestBefore = await fs.readFile(path.join(home, '.thonnas', 'global-sync-manifest.json'), 'utf8');

      const result = await sync({ dryRun: true });

      expect(result.status).toBe('dry-run');
      expect(result.wouldClean.length).toBeGreaterThan(0);
      expect(await fs.readFile(path.join(home, '.thonnas', 'global-sync-manifest.json'), 'utf8')).toBe(manifestBefore);
      expect(await fs.pathExists(at('.claude', 'commands', 'new.md'))).toBe(false);
      expect(await fs.pathExists(getGlobalBackupsDir(home))).toBe(false);
      expect(await fs.pathExists(path.join(home, '.thonnas', '.lock'))).toBe(false);
    });

    it('check reports no diff right after a sync, a diff after lib content changes, and a diff when cleanup is pending', async () => {
      await addLib('sdk', baseLib);
      await sync();
      expect((await sync({ check: true })).hasDiff).toBe(false);

      await fs.outputFile(path.join(home, '.thonnas', 'libs', 'sdk', '.rulesync', 'commands', 'plan.md'), 'plan v2');
      expect((await sync({ check: true })).hasDiff).toBe(true);

      await sync();
      await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));
      await addLib('other', { '.rulesync/commands/keep.md': 'keep' });
      await sync();
      // simulate a leftover: the manifest still names a removed output that exists unchanged
      await fs.outputFile(at('.claude', 'commands', 'ghost.md'), 'ghost');
      const { manifest } = await readGlobalSyncManifest(home);
      manifest!.outputs.push({ path: '.claude/commands/ghost.md', kind: 'file', sha256: await sha256File(at('.claude', 'commands', 'ghost.md')) });
      await writeGlobalSyncManifest(home, manifest!);
      expect((await sync({ check: true })).hasDiff).toBe(true);
    });
  });

  describe('feature gating', () => {
    it('skips unverified features with a warning and refuses unknown targets', async () => {
      await addLib('sdk', baseLib);

      const result = await sync({ features: ['rules', 'commands', 'mcp', 'hooks'] });

      expect(result.features).toEqual(['rules', 'commands']);
      expect(result.warnings.some((w) => w.includes('Feature "mcp"'))).toBe(true);
      expect(result.warnings.some((w) => w.includes('Feature "hooks"'))).toBe(true);
      await expect(sync({ targets: ['claudecode', 'codexcli'] })).rejects.toThrow(/not verified for the global sync/);
    });
  });

  it('returns nothing-to-sync and creates no manifest when no lib is installed and nothing was synced before', async () => {
    const result = await sync();
    expect(result.status).toBe('nothing-to-sync');
    expect(await fs.pathExists(path.join(home, '.thonnas', 'global-sync-manifest.json'))).toBe(false);
  });

  it('with no libs left, a previous sync is cleaned up completely', async () => {
    await addLib('sdk', baseLib);
    await sync();
    await fs.remove(path.join(home, '.thonnas', 'libs', 'sdk'));

    const result = await sync();

    expect(result.status).toBe('complete');
    expect(result.cleaned.length).toBeGreaterThan(0);
    expect((await readGlobalSyncManifest(home)).manifest!.outputs).toEqual([]);
  });

  describe('backup retention', () => {
    it('keeps the newest 10 run directories and ignores unrelated names', async () => {
      const dir = getGlobalBackupsDir(home);
      for (let i = 0; i < 12; i++) await fs.ensureDir(path.join(dir, `20260101T0000000${String(i).padStart(2, '0')}-1`));
      await fs.ensureDir(path.join(dir, 'my-manual-copy'));

      const removed = await pruneGlobalBackups(home, 10);

      expect(removed).toHaveLength(2);
      const left = await fs.readdir(dir);
      expect(left).toContain('my-manual-copy');
      expect(left.filter((n) => /^\d{8}T/.test(n))).toHaveLength(10);
      expect(left).not.toContain('20260101T000000000-1');
    });

    it('never prunes the current run', async () => {
      const dir = getGlobalBackupsDir(home);
      for (let i = 0; i < 3; i++) await fs.ensureDir(path.join(dir, `2026010${i + 1}T000000000-1`));
      const removed = await pruneGlobalBackups(home, 1, '20260101T000000000-1');
      expect(removed).not.toContain('20260101T000000000-1');
    });
  });
});

