/**
 * Global rulesync runner with a mocked generate (FEAT-017 Phase 2).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  assertRulesyncSupportsGlobal,
  DEFAULT_GLOBAL_TARGETS,
  GLOBAL_DEFAULT_FEATURES,
  planGlobalRulesync,
  readInstalledRulesyncVersion,
  runGlobalRulesync,
  withHomeDir,
} from '../rulesync-runner';

const RESULT = {
  rulesPaths: ['.claude/rules/sdk--style.md', '.claude/rules/thonnas-global-lib-registry.md'],
  commandsPaths: ['.claude/commands/plan.md', '.cursor/commands/plan.md'],
  skillsPaths: ['.claude/skills/helper/SKILL.md', '.cursor/skills/helper/SKILL.md'],
  subagentsPaths: ['.claude/agents/planner.md', '.cursor/agents/planner.md'],
  hasDiff: true,
};

describe('runGlobalRulesync (mocked rulesync)', () => {
  let tmp: string;
  let globalRoot: string;
  let savedGlobalHome: string | undefined;
  let savedHomeDir: string | undefined;
  let hadHomeDir: boolean;

  async function addLib(key: string): Promise<void> {
    const lib = path.join(globalRoot, '.thonnas', 'libs', key);
    await fs.outputJson(path.join(lib, 'thonnas-package.json'), {
      name: `@thonnas/${key}`, version: '1.0.0', thonnas: { package_type: 'lib', key, lib_type: 'sdk' },
    });
    await fs.outputFile(path.join(lib, '.rulesync', 'rules', 'style.md'), '---\ndescription: s\n---\n\n# s\n');
    await fs.outputFile(path.join(lib, '.rulesync', 'commands', 'plan.md'), 'plan');
  }

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-runner-global-'));
    globalRoot = path.join(tmp, 'home');
    await fs.ensureDir(globalRoot);
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    hadHomeDir = Object.prototype.hasOwnProperty.call(process.env, 'HOME_DIR');
    savedHomeDir = process.env.HOME_DIR;
    delete process.env.HOME_DIR;
    await addLib('sdk');
  });

  afterEach(async () => {
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    if (hadHomeDir) process.env.HOME_DIR = savedHomeDir;
    else delete process.env.HOME_DIR;
    await fs.remove(tmp);
  });

  function recordingGenerate(result: Record<string, unknown> = RESULT) {
    const calls: Array<{ options: Record<string, any>; homeDir: string | undefined; stagedFiles: string[] }> = [];
    const generate = jest.fn(async (options: Record<string, any>) => {
      const rulesyncRoot = options.inputRoots[0] as string;
      calls.push({
        options,
        homeDir: process.env.HOME_DIR,
        stagedFiles: (await fs.pathExists(rulesyncRoot)) ? (await fs.readdir(path.join(rulesyncRoot, 'rules'))).sort() : [],
      });
      return result;
    });
    return { generate, calls };
  }

  it('calls rulesync in global mode with HOME_DIR at the global root and the documented options', async () => {
    const { generate, calls } = recordingGenerate();

    await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });

    expect(calls).toHaveLength(2); // plan (dry-run) then the real run
    expect(calls.map((c) => c.options.dryRun)).toEqual([true, false]);
    for (const call of calls) {
      expect(call.homeDir).toBe(path.resolve(globalRoot));
      expect(call.options).toMatchObject({
        global: true,
        targets: DEFAULT_GLOBAL_TARGETS,
        features: GLOBAL_DEFAULT_FEATURES,
        simulateCommands: false,
        simulateSubagents: false,
        simulateSkills: false,
        silent: true,
      });
      expect(call.options.inputRoots).toHaveLength(1);
      expect(call.options.configPath).toBeUndefined();
      expect(call.options.inputRoot).toBeUndefined();
      expect(call.stagedFiles).toEqual(['sdk--style.md', 'thonnas-global-lib-registry.md']);
    }
    expect(process.env.HOME_DIR).toBeUndefined();
  });

  it('plans and does not write with dryRun, and planGlobalRulesync is the same call', async () => {
    const { generate } = recordingGenerate();

    const result = await planGlobalRulesync({ rulesyncGenerate: generate, quiet: true });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(result.dryRun).toBe(true);
    expect(result.plan.map((e) => e.path)).toContain(path.join(path.resolve(globalRoot), '.claude', 'commands', 'plan.md'));
  });

  it('returns absolute plan entries tagged with feature and tool, and flags existing files', async () => {
    const existing = path.join(globalRoot, '.claude', 'commands', 'plan.md');
    await fs.outputFile(existing, 'user wrote this');
    const { generate } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });

    const byPath = new Map(result.plan.map((e) => [e.path, e]));
    expect(byPath.get(existing)).toMatchObject({ feature: 'commands', tool: 'claudecode', exists: true });
    expect(byPath.get(path.join(globalRoot, '.cursor', 'skills', 'helper', 'SKILL.md'))).toMatchObject({
      feature: 'skills', tool: 'cursor', exists: false,
    });
    expect(result.plan.every((e) => path.isAbsolute(e.path))).toBe(true);
  });

  it('reports per-target feature counts and warns when a target gets none of a feature (AC-3.10)', async () => {
    const { generate } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });

    expect(result.perTarget.claudecode).toEqual({ rules: 2, commands: 1, skills: 1, subagents: 1 });
    expect(result.perTarget.cursor).toEqual({ commands: 1, skills: 1, subagents: 1 });
    expect(result.warnings).toEqual(expect.arrayContaining([expect.stringContaining('Target "cursor" received no rules')]));
    expect(result.warnings.filter((w) => w.includes('received no'))).toHaveLength(1);
  });

  it('does not report or warn for targets whose output directory is unknown', async () => {
    const { generate } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, targets: ['claudecode', 'codexcli'], quiet: true });

    expect(Object.keys(result.perTarget)).toEqual(['claudecode']);
    expect(result.warnings.some((w) => w.includes('codexcli'))).toBe(false);
  });

  it('honors a --targets override and passes check through', async () => {
    const { generate, calls } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, targets: ['claudecode'], check: true, quiet: true });

    expect(calls.every((c) => (c.options.targets as string[]).join() === 'claudecode')).toBe(true);
    expect(calls.map((c) => Boolean(c.options.check))).toEqual([false, true]);
    expect(result.hasDiff).toBe(true);
    expect(result.targets).toEqual(['claudecode']);
  });

  it('skips rulesync entirely and returns an empty plan when no lib contributes content', async () => {
    await fs.remove(path.join(globalRoot, '.thonnas', 'libs'));
    const { generate } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });

    expect(generate).not.toHaveBeenCalled();
    expect(result.plan).toEqual([]);
    expect(result.sourceCount).toBe(0);
  });

  it('reports libs excluded because the project has the same key', async () => {
    await addLib('dup');
    const { generate } = recordingGenerate();

    const result = await runGlobalRulesync({ rulesyncGenerate: generate, excludeLibKeys: ['dup'], quiet: true });

    expect(result.excludedLibs).toEqual([{ key: 'dup', reason: 'project-copy-wins' }]);
    expect(result.sourceCount).toBe(1);
  });

  it('removes the staging dir and keeps it only with keepTemp', async () => {
    const { generate, calls } = recordingGenerate();
    await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });
    expect(await fs.pathExists(path.dirname(calls[0].options.inputRoots[0]))).toBe(false);

    const kept = recordingGenerate();
    await runGlobalRulesync({ rulesyncGenerate: kept.generate, quiet: true, keepTemp: true });
    expect(await fs.pathExists(path.dirname(kept.calls[0].options.inputRoots[0]))).toBe(true);
  });

  describe('safety', () => {
    it('refuses under NODE_ENV=test without THONNAS_GLOBAL_HOME', async () => {
      delete process.env.THONNAS_GLOBAL_HOME;
      const { generate } = recordingGenerate();
      await expect(runGlobalRulesync({ rulesyncGenerate: generate, quiet: true })).rejects.toThrow(
        /Refusing to touch the real home/,
      );
      expect(generate).not.toHaveBeenCalled();
    });

    it('restores HOME_DIR to unset after a failing generate and removes staging (L-5)', async () => {
      let stagingRoot = '';
      const generate = jest.fn(async (options: Record<string, any>) => {
        stagingRoot = path.dirname(options.inputRoots[0]);
        throw new Error('rulesync exploded');
      });

      await expect(runGlobalRulesync({ rulesyncGenerate: generate, quiet: true })).rejects.toThrow('rulesync exploded');

      expect(process.env.HOME_DIR).toBeUndefined();
      expect(await fs.pathExists(stagingRoot)).toBe(false);
      // nothing but the lib install tree exists under the global root
      expect((await fs.readdir(globalRoot)).sort()).toEqual(['.thonnas']);
      expect((await fs.readdir(path.join(globalRoot, '.thonnas'))).sort()).toEqual(['libs', 'tmp']);
    });

    it('restores a previously set HOME_DIR value', async () => {
      process.env.HOME_DIR = 'previous-value';
      const { generate, calls } = recordingGenerate();
      await runGlobalRulesync({ rulesyncGenerate: generate, quiet: true });
      expect(calls[0].homeDir).toBe(path.resolve(globalRoot));
      expect(process.env.HOME_DIR).toBe('previous-value');
    });

    it('withHomeDir is not re-entrant and restores state when its callback throws', async () => {
      await expect(withHomeDir('a', async () => withHomeDir('b', async () => 1))).rejects.toThrow(/not re-entrant/);
      expect(process.env.HOME_DIR).toBeUndefined();
      await expect(withHomeDir('a', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
      expect(process.env.HOME_DIR).toBeUndefined();
      // usable again afterwards
      await expect(withHomeDir('c', async () => process.env.HOME_DIR)).resolves.toBe('c');
    });
  });

  describe('rulesync version guard', () => {
    it('refuses an injected rulesync 8.x with a message naming the version', async () => {
      const { generate } = recordingGenerate();
      await expect(runGlobalRulesync({ rulesyncGenerate: generate, rulesyncVersion: () => '8.32.0', quiet: true })).rejects.toThrow(
        /rulesync 43 or newer, but 8\.32\.0 is installed/,
      );
      expect(generate).not.toHaveBeenCalled();
    });

    it('accepts 43+, unknown (bundled) and the real installed version', async () => {
      await expect(assertRulesyncSupportsGlobal(() => '43.15.0')).resolves.toBeUndefined();
      await expect(assertRulesyncSupportsGlobal(() => '50.0.1')).resolves.toBeUndefined();
      await expect(assertRulesyncSupportsGlobal(() => undefined)).resolves.toBeUndefined();
      await expect(assertRulesyncSupportsGlobal()).resolves.toBeUndefined();
    });

    it('really detects the installed rulesync version (so the guard is not silently disabled)', () => {
      expect(readInstalledRulesyncVersion()).toMatch(/^(4[3-9]|[5-9]\d|\d{3,})\./);
    });
  });
});

