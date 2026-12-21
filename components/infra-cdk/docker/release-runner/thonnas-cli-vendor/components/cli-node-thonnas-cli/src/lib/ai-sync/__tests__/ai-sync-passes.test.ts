/**
 * `ai sync` pass orchestration (FEAT-017 Phase 4): one test per stated rule, written before the code (L-19).
 * runAiRulesync and runGlobalSync are injected as mocks; the global root and the project are real temp directories.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { ThonnasError } from '../../errors';
import { runAiSyncPasses, resolveGlobalTargets } from '../ai-sync-passes';

const PROJECT_RESULT = {
  targets: ['agentsmd', 'cursor'],
  aggregation: {
    scope: 'project',
    excludedLibs: [],
    tempRoot: '/tmp/x',
    rulesyncRoot: '/tmp/x/.rulesync',
    sources: [{ kind: 'lib', name: 'dup', path: '/p/.thonnas/libs/dup', rulesyncPath: '', order: 0 }],
    warnings: ['shared warning'],
    generated: { componentRegistryPath: '', moduleRegistryPath: '', libRegistryPath: '', strategyRegistryPath: '' },
  },
  rulesync: { rulesCount: 1, commandsCount: 1, subagentsCount: 0, skillsCount: 0 },
};

const globalResult = (over: Record<string, unknown> = {}) => ({
  scope: 'global',
  status: 'complete',
  targets: ['claudecode', 'cursor'],
  files: [{ relative: '.claude/commands/a.md', action: 'create' }],
  backups: [],
  cleaned: [],
  keptEdited: [],
  wouldClean: [],
  skipped: [],
  warnings: ['shared warning', 'global only warning'],
  excludedLibs: [],
  ...over,
});

describe('runAiSyncPasses', () => {
  let tmp: string;
  let globalRoot: string;
  let projectRoot: string;
  let saved: string | undefined;
  let runProject: jest.Mock;
  let runGlobal: jest.Mock;

  async function addGlobalLib(key: string): Promise<void> {
    const lib = path.join(globalRoot, '.thonnas', 'libs', key);
    await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key } });
    await fs.outputFile(path.join(lib, '.rulesync', 'commands', 'x.md'), 'x');
  }
  async function addProjectLib(key: string): Promise<void> {
    const lib = path.join(projectRoot, '.thonnas', 'libs', key);
    await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key } });
  }
  const run = (over: Record<string, unknown> = {}) =>
    runAiSyncPasses({ projectRoot, quiet: true, runProject, runGlobal, ...over } as any);

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-sync-passes-'));
    globalRoot = path.join(tmp, 'home');
    projectRoot = path.join(tmp, 'project');
    await fs.ensureDir(projectRoot);
    saved = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    runProject = jest.fn().mockResolvedValue(PROJECT_RESULT);
    runGlobal = jest.fn().mockResolvedValue(globalResult());
  });

  afterEach(async () => {
    if (saved === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = saved;
    await fs.remove(tmp);
  });

  describe('which passes run', () => {
    it('no global libs and no manifest: project pass only, and nothing is created under the global root (AC-3.3)', async () => {
      const result = await run();

      expect(runProject).toHaveBeenCalledTimes(1);
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.project.status).toBe('ok');
      expect(result.global).toMatchObject({ status: 'skipped', reason: expect.stringContaining('no machine-wide libs') });
      expect(await fs.pathExists(globalRoot)).toBe(false);
    });

    it('with global libs the project pass runs first and then the global pass (AC-3.1)', async () => {
      await addGlobalLib('other');
      const order: string[] = [];
      runProject.mockImplementation(async () => { order.push('project'); return PROJECT_RESULT; });
      runGlobal.mockImplementation(async () => { order.push('global'); return globalResult(); });

      const result = await run();

      expect(order).toEqual(['project', 'global']);
      expect(result.global.status).toBe('ok');
    });

    it('--no-global runs only the project pass even with global libs (AC-6.1)', async () => {
      await addGlobalLib('other');
      const result = await run({ noGlobal: true });
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.global).toMatchObject({ status: 'skipped', reason: '--no-global' });
    });

    it('--global-only runs only the global pass (AC-6.1)', async () => {
      await addGlobalLib('other');
      const result = await run({ globalOnly: true });
      expect(runProject).not.toHaveBeenCalled();
      expect(runGlobal).toHaveBeenCalledTimes(1);
      expect(result.project).toMatchObject({ status: 'skipped', reason: '--global-only' });
    });

    it('the two flags together are a usage error with exit code 2 and nothing runs', async () => {
      await addGlobalLib('other');
      await expect(run({ noGlobal: true, globalOnly: true })).rejects.toThrow(ThonnasError);
      await expect(run({ noGlobal: true, globalOnly: true })).rejects.toMatchObject({ exitCode: 2 });
      expect(runProject).not.toHaveBeenCalled();
      expect(runGlobal).not.toHaveBeenCalled();
    });

    it('outside a project the global pass runs alone instead of failing (AC-3.2)', async () => {
      await addGlobalLib('other');
      const result = await run({ projectRoot: null });
      expect(runProject).not.toHaveBeenCalled();
      expect(runGlobal).toHaveBeenCalledTimes(1);
      expect(result.project).toMatchObject({ status: 'skipped', reason: 'not inside a thonnas project' });
    });

    it('outside a project with nothing global: exit-0 style "nothing to sync" with a pointer to install -g (AC-3.8)', async () => {
      const result = await run({ projectRoot: null });
      expect(runProject).not.toHaveBeenCalled();
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.nothingToSync).toBe(true);
      expect(result.notices.join('\n')).toMatch(/nothing to sync.*thonnas install <lib> -g/is);
      expect(result.failed).toBe(false);
    });

    it('no global libs but an earlier sync left a manifest with outputs: the global pass runs to clean up', async () => {
      await fs.outputJson(path.join(globalRoot, '.thonnas', 'global-sync-manifest.json'), {
        version: 1, status: 'complete', targets: ['claudecode'], features: ['commands'], libs: [], lastRun: 'x', rulesyncVersion: 'x',
        outputs: [{ path: '.claude/commands/old.md', kind: 'file', sha256: 'abc' }],
      });
      const result = await run();
      expect(runGlobal).toHaveBeenCalledTimes(1);
      expect(result.global.status).toBe('ok');
    });

    it('under NODE_ENV=test without THONNAS_GLOBAL_HOME the global pass is skipped and the real home is never read', async () => {
      delete process.env.THONNAS_GLOBAL_HOME;
      const result = await run();
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.global).toMatchObject({ status: 'skipped', reason: expect.stringContaining('THONNAS_GLOBAL_HOME') });
    });
  });

  describe('project wins over global (AC-5.1, AC-5.2)', () => {
    it('a lib key present in the project is excluded from the global pass and named in a notice', async () => {
      await addGlobalLib('dup');
      await addGlobalLib('other');
      await addProjectLib('dup');
      runGlobal.mockResolvedValue(globalResult({ excludedLibs: [{ key: 'dup', reason: 'project-copy-wins' }] }));

      const result = await run();

      expect(runGlobal).toHaveBeenCalledWith(expect.objectContaining({ excludeLibKeys: ['dup'] }));
      expect(result.notices.join('\n')).toMatch(/dup.*project copy wins/is);
    });

    it('outside a project nothing is excluded', async () => {
      await addGlobalLib('dup');
      await run({ projectRoot: null });
      expect(runGlobal).toHaveBeenCalledWith(expect.objectContaining({ excludeLibKeys: [] }));
    });
  });

  describe('independent passes and exit status (AC-3.7)', () => {
    it('a failing project pass does not stop the global pass; both are reported and the run failed', async () => {
      await addGlobalLib('other');
      runProject.mockRejectedValue(new Error('rulesync exploded'));

      const result = await run();

      expect(runGlobal).toHaveBeenCalledTimes(1);
      expect(result.project).toMatchObject({ status: 'failed', error: 'rulesync exploded' });
      expect(result.global.status).toBe('ok');
      expect(result.failed).toBe(true);
    });

    it('a failing global pass keeps the project result and fails the run', async () => {
      await addGlobalLib('other');
      runGlobal.mockRejectedValue(new Error('disk full'));

      const result = await run();

      expect(result.project.status).toBe('ok');
      expect(result.global).toMatchObject({ status: 'failed', error: 'disk full' });
      expect(result.failed).toBe(true);
    });

    it('both passes succeeding is not a failure', async () => {
      await addGlobalLib('other');
      expect((await run()).failed).toBe(false);
    });
  });

  describe('targets (AC-3.5)', () => {
    it('--targets applies to both passes; the global pass uses the claudecode/cursor overlap and notes the rest', async () => {
      await addGlobalLib('other');

      const result = await run({ targets: ['agentsmd', 'cursor'] });

      expect(runProject).toHaveBeenCalledWith(expect.objectContaining({ targets: ['agentsmd', 'cursor'] }));
      expect(runGlobal).toHaveBeenCalledWith(expect.objectContaining({ targets: ['cursor'] }));
      expect(result.notices.join('\n')).toMatch(/agentsmd.*not supported.*global/is);
    });

    it('a --targets list with no global-capable target skips the global pass without failing', async () => {
      await addGlobalLib('other');
      const result = await run({ targets: ['agentsmd'] });
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.global).toMatchObject({ status: 'skipped', reason: expect.stringContaining('no global-capable target') });
      expect(result.failed).toBe(false);
    });

    it('resolveGlobalTargets: flag, then pref, then default', () => {
      expect(resolveGlobalTargets(['cursor'], ['claudecode'])).toMatchObject({ targets: ['cursor'] });
      expect(resolveGlobalTargets(undefined, ['claudecode'])).toMatchObject({ targets: ['claudecode'] });
      expect(resolveGlobalTargets(undefined, undefined)).toMatchObject({ targets: ['claudecode', 'cursor'] });
      expect(resolveGlobalTargets(['agentsmd', 'cursor'], undefined)).toEqual({ targets: ['cursor'], ignored: ['agentsmd'] });
    });
  });

  describe('flags override prefs override defaults (AC-6.4)', () => {
    it('the pref ai.global.enabled=false skips the global pass', async () => {
      await addGlobalLib('other');
      const result = await run({ prefs: { enabled: false } });
      expect(runGlobal).not.toHaveBeenCalled();
      expect(result.global).toMatchObject({ status: 'skipped', reason: expect.stringContaining('ai.global.enabled') });
    });

    it('--global-only overrides the pref', async () => {
      await addGlobalLib('other');
      await run({ prefs: { enabled: false }, globalOnly: true });
      expect(runGlobal).toHaveBeenCalledTimes(1);
    });

    it('the pref targets are used without a flag, and the flag wins when given', async () => {
      await addGlobalLib('other');
      await run({ prefs: { enabled: true, targets: ['claudecode'] } });
      expect(runGlobal).toHaveBeenLastCalledWith(expect.objectContaining({ targets: ['claudecode'] }));
      await run({ prefs: { enabled: true, targets: ['claudecode'] }, targets: ['cursor'] });
      expect(runGlobal).toHaveBeenLastCalledWith(expect.objectContaining({ targets: ['cursor'] }));
    });
  });

  describe('dry-run, check and consent flags (AC-6.2)', () => {
    it('passes dryRun, check and yes to both passes', async () => {
      await addGlobalLib('other');
      await run({ dryRun: true, check: true, yes: true });
      expect(runProject).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true, check: true }));
      expect(runGlobal).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true, check: true, yes: true }));
    });

    it('check mode reports an out-of-date global output as a failed check', async () => {
      await addGlobalLib('other');
      runGlobal.mockResolvedValue(globalResult({ status: 'checked', hasDiff: true }));
      const result = await run({ check: true });
      expect(result.checkFailed).toBe(true);
      const clean = await (async () => { runGlobal.mockResolvedValue(globalResult({ status: 'checked', hasDiff: false })); return run({ check: true }); })();
      expect(clean.checkFailed).toBe(false);
    });
  });

  describe('messages (AC-6.3, AC-3.9)', () => {
    it('one home notice when a project sync also wrote machine-wide files, none for --global-only or --no-global', async () => {
      await addGlobalLib('other');
      const both = await run();
      expect(both.notices.filter((n) => /also applied/i.test(n))).toHaveLength(1);
      expect((await run({ globalOnly: true })).notices.some((n) => /also applied/i.test(n))).toBe(false);
      expect((await run({ noGlobal: true })).notices.some((n) => /also applied/i.test(n))).toBe(false);
    });

    it('no home notice when the global pass wrote nothing', async () => {
      await addGlobalLib('other');
      runGlobal.mockResolvedValue(globalResult({ files: [{ relative: '.claude/commands/a.md', action: 'unchanged' }] }));
      expect((await run()).notices.some((n) => /also applied/i.test(n))).toBe(false);
    });

    it('each warning appears once even when both passes report it', async () => {
      await addGlobalLib('other');
      const result = await run();
      expect(result.warnings.filter((w) => w === 'shared warning')).toHaveLength(1);
      expect(result.warnings).toContain('global only warning');
    });
  });
});

