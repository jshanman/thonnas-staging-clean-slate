/**
 * Integration: the safe global sync with the REAL rulesync, run through the built runner in a child process
 * against a temp global home (FEAT-017 Phase 3). The real home directories thonnas could write stay unchanged.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { describeIfDist, runBuiltGlobalSync } from '../helpers/global-rulesync-runner';
import { realHomeSnapshot } from '../helpers/real-home-snapshot';
import type { GlobalSyncManifest, GlobalSyncResult } from '../../src/lib/ai-sync/global-sync';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'global-lib', 'fx-rules');
const sync = (options: Record<string, unknown> = {}) => runBuiltGlobalSync<GlobalSyncResult>(options);

describeIfDist('Integration: global sync (real rulesync, temp home)', () => {
  let tmp: string;
  let home: string;
  let savedGlobalHome: string | undefined;
  let realBefore: string;
  const at = (...p: string[]) => path.join(home, ...p);

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-sync-it-'));
    home = path.join(tmp, 'home');
    await fs.copy(FIXTURE, at('.thonnas', 'libs', 'fx-rules'));
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = home;
    realBefore = await realHomeSnapshot();
  });

  afterEach(async () => {
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  const manifest = async (): Promise<GlobalSyncManifest> => fs.readJson(at('.thonnas', 'global-sync-manifest.json'));

  it('first sync writes and records, second sync is a no-op, and the real home is untouched', async () => {
    const first = sync();
    expect(first.status).toBe('complete');
    expect(first.files.length).toBeGreaterThanOrEqual(10);
    expect(first.files.every((f) => f.action === 'create')).toBe(true);
    expect((await manifest()).status).toBe('complete');
    const stamp = (await fs.stat(at('.claude', 'commands', 'fx-plan.md'))).mtimeMs;

    const second = sync();

    expect(second.files.every((f) => f.action === 'unchanged')).toBe(true);
    expect(second.backups).toEqual([]);
    expect((await fs.stat(at('.claude', 'commands', 'fx-plan.md'))).mtimeMs).toBe(stamp);
    expect(sync({ check: true }).hasDiff).toBe(false);
    expect(await fs.pathExists(at('.thonnas', 'backups'))).toBe(false);
    expect(await realHomeSnapshot()).toBe(realBefore);
  });

  it('backs up a user file that rulesync would replace, and the backup restores its bytes', async () => {
    await fs.outputFile(at('.claude', 'commands', 'fx-plan.md'), 'MY OWN COMMAND');
    await fs.outputFile(at('.claude', 'CLAUDE.md'), '# my own instructions\n');

    const result = sync();

    const backup = result.backups.find((b) => b.path === '.claude/commands/fx-plan.md')!;
    expect(await fs.readFile(backup.backup!, 'utf8')).toBe('MY OWN COMMAND');
    expect((await fs.readFile(at('.claude', 'commands', 'fx-plan.md'), 'utf8'))).not.toBe('MY OWN COMMAND');
    // restoring puts the original back
    await fs.copy(backup.backup!, at('.claude', 'commands', 'fx-plan.md'), { overwrite: true });
    expect(await fs.readFile(at('.claude', 'commands', 'fx-plan.md'), 'utf8')).toBe('MY OWN COMMAND');
    expect(await fs.readFile(at('.claude', 'CLAUDE.md'), 'utf8')).toBe('# my own instructions\n');
  });

  it('after the lib is removed, a sync deletes only owned unedited outputs and keeps edited ones', async () => {
    sync();
    await fs.writeFile(at('.claude', 'commands', 'fx-plan.md'), 'edited after sync');
    await fs.outputFile(at('.claude', 'commands', 'mine.md'), 'user-authored');
    await fs.remove(at('.thonnas', 'libs', 'fx-rules'));

    const result = sync();

    expect(result.status).toBe('complete');
    expect(result.keptEdited).toContain('.claude/commands/fx-plan.md');
    expect(await fs.readFile(at('.claude', 'commands', 'fx-plan.md'), 'utf8')).toBe('edited after sync');
    expect(await fs.pathExists(at('.cursor', 'commands', 'fx-plan.md'))).toBe(false);
    expect(await fs.pathExists(at('.claude', 'skills', 'fx-skill'))).toBe(false);
    expect(await fs.pathExists(at('.claude', 'agents', 'fx-agent.md'))).toBe(false);
    expect(await fs.readFile(at('.claude', 'commands', 'mine.md'), 'utf8')).toBe('user-authored');
    expect((await manifest()).outputs).toEqual([]);
    expect(await realHomeSnapshot()).toBe(realBefore);
  });

  it('refuses unverified opt-in features even with yes', () => {
    const result = sync({ features: ['rules', 'commands', 'mcp', 'hooks', 'permissions'], yes: true });

    expect(result.features).toEqual(['rules', 'commands']);
    expect(result.warnings.filter((w) => w.includes('is not verified for')).length).toBe(3);
  });

  it('dry-run writes nothing', async () => {
    const result = sync({ dryRun: true });

    expect(result.status).toBe('dry-run');
    expect(await fs.pathExists(at('.claude'))).toBe(false);
    expect(await fs.pathExists(at('.thonnas', 'global-sync-manifest.json'))).toBe(false);
  });
});

