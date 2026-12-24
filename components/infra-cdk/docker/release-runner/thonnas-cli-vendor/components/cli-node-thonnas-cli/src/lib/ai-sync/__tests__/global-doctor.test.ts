/**
 * `collectGlobalDoctorReport`: what `thonnas doctor` shows about machine-wide libs and their global outputs
 * (FEAT-017 Phase 5, AC-7.1). Real files in a temp global root; only the out-of-date check (rulesync) is injected.
 * One test per stated rule (L-19).
 */
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { collectGlobalDoctorReport } from '../global-doctor';
import type { GlobalSyncResult } from '../global-sync';

const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

describe('collectGlobalDoctorReport', () => {
  let root: string;
  let saved: Record<string, string | undefined>;

  const at = (...p: string[]) => path.join(root, ...p);

  async function addLib(key: string, version = '1.0.0', base = root): Promise<void> {
    await fs.outputJson(path.join(base, '.thonnas', 'libs', key, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version,
      thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
    });
  }

  async function writeOutput(rel: string, content: string): Promise<string> {
    await fs.outputFile(at(...rel.split('/')), content);
    return sha(content);
  }

  async function writeManifest(outputs: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Promise<void> {
    await fs.outputJson(at('.thonnas', 'global-sync-manifest.json'), {
      version: 1,
      lastRun: '2026-11-27T10:00:00.000Z',
      status: 'complete',
      rulesyncVersion: '1.0.0',
      targets: ['claudecode', 'cursor'],
      features: ['rules', 'commands'],
      libs: [{ key: 'fx', version: '1.0.0' }],
      outputs,
      ...extra,
    });
  }

  const checked = (files: Array<{ relative: string; action: 'create' | 'update' | 'unchanged'; sourceLib?: string }>): typeof import('../global-sync').runGlobalSync =>
    (async () =>
      ({
        scope: 'global',
        status: 'checked',
        hasDiff: files.some((f) => f.action !== 'unchanged'),
        files: files.map((f) => ({ path: at(...f.relative.split('/')), feature: 'commands', tool: 'claudecode', ...f })),
        wouldClean: [],
        warnings: [],
      }) as unknown as GlobalSyncResult) as never;

  const noCheck = checked([]);

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-doctor-'));
    saved = { THONNAS_GLOBAL_HOME: process.env.THONNAS_GLOBAL_HOME };
    process.env.THONNAS_GLOBAL_HOME = root;
  });

  afterEach(async () => {
    if (saved.THONNAS_GLOBAL_HOME === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = saved.THONNAS_GLOBAL_HOME;
    await fs.remove(root);
  });

  it('returns no report and creates nothing when there are no global libs and no manifest', async () => {
    await fs.remove(root);

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report).toBeNull();
    expect(await fs.pathExists(root)).toBe(false);
  });

  it('returns no report for a manifest without outputs and no libs', async () => {
    await writeManifest([]);
    expect(await collectGlobalDoctorReport({ runCheck: noCheck })).toBeNull();
  });

  it('lists the installed global libs with key and version', async () => {
    await addLib('fx', '1.2.3');
    await addLib('other', '0.1.0');

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.libs).toEqual([
      { key: 'fx', version: '1.2.3' },
      { key: 'other', version: '0.1.0' },
    ]);
    expect(report?.manifest.status).toBe('none');
  });

  it('classifies an output that matches its recorded sha256 as ok, with tool and feature from its path', async () => {
    await addLib('fx');
    const hash = await writeOutput('.claude/commands/fx-plan.md', 'plan');
    await writeManifest([{ path: '.claude/commands/fx-plan.md', kind: 'file', sourceLib: 'fx', sha256: hash }]);

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.outputs).toEqual([
      { path: '.claude/commands/fx-plan.md', tool: 'claude', feature: 'commands', sourceLib: 'fx', state: 'ok' },
    ]);
    expect(report?.failed).toBe(false);
    expect(report?.hints).toEqual([]);
  });

  it('reports a deleted output as missing and an edited one as edited, never as stale', async () => {
    await addLib('fx');
    const one = await writeOutput('.claude/commands/a.md', 'a');
    const two = sha('original');
    await writeOutput('.claude/commands/b.md', 'changed by the user');
    await writeManifest([
      { path: '.claude/commands/a.md', kind: 'file', sourceLib: 'fx', sha256: one },
      { path: '.claude/commands/gone.md', kind: 'file', sourceLib: 'fx', sha256: sha('x') },
      { path: '.claude/commands/b.md', kind: 'file', sourceLib: 'fx', sha256: two },
    ]);
    await fs.remove(at('.claude', 'commands', 'a.md')); // deleted after the sync

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    const state = (p: string) => report?.outputs.find((o) => o.path === p)?.state;
    expect(state('.claude/commands/a.md')).toBe('missing');
    expect(state('.claude/commands/gone.md')).toBe('missing');
    expect(state('.claude/commands/b.md')).toBe('edited');
    expect(report?.failed).toBe(false);
    expect(report?.hints.join('\n')).toMatch(/thonnas ai sync/);
    expect(report?.hints.join('\n')).toMatch(/edited/i);
  });

  it('reports an incomplete manifest with the hint to run a sync, and outputs without a sha256 as unconfirmed', async () => {
    await addLib('fx');
    await writeOutput('.claude/commands/a.md', 'a');
    await writeManifest([{ path: '.claude/commands/a.md', kind: 'file', sourceLib: 'fx' }], { status: 'incomplete' });

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.manifest.status).toBe('incomplete');
    expect(report?.outputs[0].state).toBe('unconfirmed');
    expect(report?.hints.join('\n')).toMatch(/interrupted|incomplete/i);
    expect(report?.failed).toBe(false);
  });

  it('treats an unreadable manifest as the only failure and still lists the libs', async () => {
    await addLib('fx');
    await fs.outputFile(at('.thonnas', 'global-sync-manifest.json'), '{ "version": 1, "outputs": [');

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.failed).toBe(true);
    expect(report?.manifest.status).toBe('untrusted');
    expect(report?.manifest.reason).toMatch(/unreadable/);
    expect(report?.libs.map((lib) => lib.key)).toEqual(['fx']);
    expect(report?.outOfDate.checked).toBe(false);
  });

  it('reports an output path that fails the containment check as unsafe for that output only', async () => {
    await addLib('fx');
    const hash = await writeOutput('.claude/commands/a.md', 'a');
    await writeManifest([
      { path: '.claude/commands/a.md', kind: 'file', sourceLib: 'fx', sha256: hash },
      { path: '../../etc/passwd', kind: 'file', sourceLib: 'fx', sha256: sha('x') },
    ]);

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.outputs.find((o) => o.path === '../../etc/passwd')?.state).toBe('unsafe');
    expect(report?.outputs.find((o) => o.path === '.claude/commands/a.md')?.state).toBe('ok');
    expect(report?.manifest.status).toBe('ok');
    expect(report?.failed).toBe(false);
  });

  it('reports outputs whose lib is no longer installed as orphaned with the cleanup hint', async () => {
    await addLib('fx');
    const hash = await writeOutput('.claude/commands/old.md', 'old');
    await writeManifest([{ path: '.claude/commands/old.md', kind: 'file', sourceLib: 'removed-lib', sha256: hash }]);

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.outputs[0].state).toBe('orphaned');
    expect(report?.hints.join('\n')).toMatch(/outside a project|lib remove/);
  });

  it('is reported even when only a manifest with outputs remains (no libs left)', async () => {
    const hash = await writeOutput('.claude/commands/old.md', 'old');
    await writeManifest([{ path: '.claude/commands/old.md', kind: 'file', sourceLib: 'removed-lib', sha256: hash }]);

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.libs).toEqual([]);
    expect(report?.outputs[0].state).toBe('orphaned');
    expect(report?.outOfDate.checked).toBe(false); // nothing to render without libs
  });

  it('lists the backups newest first with the restore hint', async () => {
    await addLib('fx');
    for (const name of ['20261101T100000000-1', '20261103T100000000-2', '20261102T100000000-3']) {
      await fs.outputFile(at('.thonnas', 'backups', name, '.claude', 'commands', 'x.md'), 'x');
    }
    await fs.ensureDir(at('.thonnas', 'backups', 'not-a-run'));

    const report = await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(report?.backups.map((b) => b.name)).toEqual(['20261103T100000000-2', '20261102T100000000-3', '20261101T100000000-1']);
    expect(report?.backups[0].files).toBe(1);
    expect(report?.hints.join('\n')).toMatch(/restore.*copy/i);
  });

  describe('out-of-date check (runs the sync in check mode)', () => {
    it('classifies stale, unapplied, missing and edited files and passes the project-wins keys', async () => {
      await addLib('fx');
      const okHash = await writeOutput('.claude/commands/ok.md', 'ok');
      const staleHash = await writeOutput('.claude/commands/stale.md', 'old content');
      await writeOutput('.claude/commands/edited.md', 'user text');
      await writeManifest([
        { path: '.claude/commands/ok.md', kind: 'file', sourceLib: 'fx', sha256: okHash },
        { path: '.claude/commands/stale.md', kind: 'file', sourceLib: 'fx', sha256: staleHash },
        { path: '.claude/commands/edited.md', kind: 'file', sourceLib: 'fx', sha256: sha('original') },
        { path: '.claude/commands/missing.md', kind: 'file', sourceLib: 'fx', sha256: sha('m') },
      ]);
      const project = path.join(root, 'proj');
      await addLib('dup', '1.0.0', project);
      let received: { excludeLibKeys?: string[]; check?: boolean; targets?: string[] } | undefined;
      const runCheck = (async (options: never) => {
        received = options;
        return (await checked([
          { relative: '.claude/commands/ok.md', action: 'unchanged' },
          { relative: '.claude/commands/stale.md', action: 'update', sourceLib: 'fx' },
          { relative: '.claude/commands/edited.md', action: 'update', sourceLib: 'fx' },
          { relative: '.claude/commands/missing.md', action: 'create', sourceLib: 'fx' },
          { relative: '.claude/commands/new.md', action: 'create', sourceLib: 'fx' },
        ])(options as never)) as GlobalSyncResult;
      }) as never;

      const report = await collectGlobalDoctorReport({ runCheck, projectRoot: project });

      expect(received).toMatchObject({ check: true, excludeLibKeys: ['dup'], targets: ['claudecode', 'cursor'] });
      const state = (p: string) => report?.outputs.find((o) => o.path === p)?.state;
      expect(state('.claude/commands/ok.md')).toBe('ok');
      expect(state('.claude/commands/stale.md')).toBe('stale');
      expect(state('.claude/commands/edited.md')).toBe('edited');
      expect(state('.claude/commands/missing.md')).toBe('missing');
      expect(state('.claude/commands/new.md')).toBe('unapplied');
      expect(report?.outOfDate).toMatchObject({ checked: true });
      expect(report?.outOfDate.files.map((f) => f.path).sort()).toEqual([
        '.claude/commands/edited.md',
        '.claude/commands/missing.md',
        '.claude/commands/new.md',
        '.claude/commands/stale.md',
      ]);
      expect(report?.failed).toBe(false);
    });

    it('treats libs that were never synced as unapplied', async () => {
      await addLib('fx');
      const runCheck = checked([{ relative: '.claude/commands/new.md', action: 'create', sourceLib: 'fx' }]);

      const report = await collectGlobalDoctorReport({ runCheck });

      expect(report?.manifest.status).toBe('none');
      expect(report?.outputs).toEqual([
        expect.objectContaining({ path: '.claude/commands/new.md', state: 'unapplied', sourceLib: 'fx' }),
      ]);
      expect(report?.hints.join('\n')).toMatch(/thonnas ai sync/);
    });

    it('turns a failing check into a warning with a reason, never a failure', async () => {
      await addLib('fx');
      const runCheck = (async () => {
        throw new Error('rulesync could not run');
      }) as never;

      const report = await collectGlobalDoctorReport({ runCheck });

      expect(report?.failed).toBe(false);
      expect(report?.outOfDate).toMatchObject({ checked: false });
      expect(report?.outOfDate.reason).toMatch(/rulesync could not run/);
      expect(report?.warnings.join('\n')).toMatch(/rulesync could not run/);
    });

    it('does not run the check when the check option is off', async () => {
      await addLib('fx');
      const runCheck = jest.fn();

      const report = await collectGlobalDoctorReport({ runCheck: runCheck as never, checkOutOfDate: false });

      expect(runCheck).not.toHaveBeenCalled();
      expect(report?.outOfDate.checked).toBe(false);
    });

    it('reports an unrecorded path that exists with other content as a conflict, not as unapplied', async () => {
      await addLib('fx');
      await writeOutput('.claude/commands/mine.md', 'my own file');
      const runCheck = checked([
        { relative: '.claude/commands/mine.md', action: 'update', sourceLib: 'fx' },
        { relative: '.claude/commands/new.md', action: 'create', sourceLib: 'fx' },
      ]);

      const report = await collectGlobalDoctorReport({ runCheck });

      const state = (p: string) => report?.outputs.find((o) => o.path === p)?.state;
      expect(state('.claude/commands/mine.md')).toBe('conflict');
      expect(state('.claude/commands/new.md')).toBe('unapplied');
      expect(report?.hints.join('\n')).toMatch(/backs it up and replaces it/);
    });

    it('does not run the check when ai.global.enabled is false, and says why', async () => {
      await addLib('fx');
      await fs.outputJson(at('.thonnas', 'preferences', 'thonnas-cli.json'), { ai: { global: { enabled: false } } });
      const runCheck = jest.fn();

      const report = await collectGlobalDoctorReport({ runCheck: runCheck as never });

      expect(runCheck).not.toHaveBeenCalled();
      expect(report?.outOfDate).toMatchObject({ checked: false });
      expect(report?.outOfDate.reason).toMatch(/ai\.global\.enabled/);
    });

    it('uses the preferred targets when there is no manifest yet', async () => {
      await addLib('fx');
      await fs.outputJson(at('.thonnas', 'preferences', 'thonnas-cli.json'), { ai: { global: { targets: 'cursor' } } });
      let received: { targets?: string[] } | undefined;
      const runCheck = (async (options: never) => {
        received = options;
        return (await noCheck(options as never)) as GlobalSyncResult;
      }) as never;

      await collectGlobalDoctorReport({ runCheck });

      expect(received?.targets).toEqual(['cursor']);
    });

    it('removes only its own scratch directories, never another sync\'s', async () => {
      await addLib('fx');
      const runCheck = (async () => {
        await fs.outputFile(at('.thonnas', 'tmp', `render-20261127T000000000-${process.pid}`, 'f'), 'mine');
        await fs.outputFile(at('.thonnas', 'tmp', 'render-20261127T000000001-999999', 'f'), 'another sync');
        return (await noCheck({} as never)) as GlobalSyncResult;
      }) as never;

      await collectGlobalDoctorReport({ runCheck });

      expect(await fs.pathExists(at('.thonnas', 'tmp', `render-20261127T000000000-${process.pid}`))).toBe(false);
      expect(await fs.pathExists(at('.thonnas', 'tmp', 'render-20261127T000000001-999999', 'f'))).toBe(true);
    });

    it('leaves nothing behind in the global root, even when the check throws', async () => {
      await addLib('fx');
      const runCheck = (async () => {
        await fs.outputFile(at('.thonnas', 'tmp', `render-x-${process.pid}`, 'f'), 'x'); // what the real runner would leave if it crashed
        throw new Error('boom');
      }) as never;

      await collectGlobalDoctorReport({ runCheck });

      expect(await fs.pathExists(at('.thonnas', 'tmp'))).toBe(false);
    });
  });

  it('takes no lock and writes no file besides what the check itself creates and removes', async () => {
    await addLib('fx');
    const hash = await writeOutput('.claude/commands/a.md', 'a');
    await writeManifest([{ path: '.claude/commands/a.md', kind: 'file', sourceLib: 'fx', sha256: hash }]);
    const listing = async () => (await fs.readdir(at('.thonnas'))).sort();
    const before = await listing();

    await collectGlobalDoctorReport({ runCheck: noCheck });

    expect(await listing()).toEqual(before);
    expect(await fs.pathExists(at('.thonnas', 'lock'))).toBe(false);
  });

  it('is skipped silently under NODE_ENV=test without an isolated global root', async () => {
    delete process.env.THONNAS_GLOBAL_HOME;
    delete process.env.THONNAS_HOME;

    expect(await collectGlobalDoctorReport({ runCheck: noCheck })).toBeNull();
  });

  it('is not collected for a scoped doctor run (--components or --modules)', async () => {
    await addLib('fx');

    expect(await collectGlobalDoctorReport({ runCheck: noCheck, scoped: true })).toBeNull();
  });
});

