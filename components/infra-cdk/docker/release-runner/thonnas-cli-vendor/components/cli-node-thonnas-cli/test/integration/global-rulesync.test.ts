/**
 * Integration: the global pass with the REAL rulesync against a temp global home (FEAT-017 Phase 2).
 * The built runner runs in a child process (L-11); the real-home directories thonnas could write must stay unchanged.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { describeIfDist, runBuiltGlobalRulesync } from '../helpers/global-rulesync-runner';
import { filesUnder, realHomeSnapshot } from '../helpers/real-home-snapshot';
import type { GlobalRulesyncResult } from '../../src/lib/ai-sync/rulesync-runner';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'global-lib', 'fx-rules');
const run = (options: Record<string, unknown> = {}) => runBuiltGlobalRulesync<GlobalRulesyncResult>(options);

describeIfDist('Integration: global rulesync pass (real rulesync, temp home)', () => {
  let tmp: string;
  let globalRoot: string;
  let savedGlobalHome: string | undefined;
  let realBefore: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-rulesync-'));
    globalRoot = path.join(tmp, 'home');
    await fs.copy(FIXTURE, path.join(globalRoot, '.thonnas', 'libs', 'fx-rules'));
    savedGlobalHome = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = globalRoot;
    realBefore = await realHomeSnapshot();
  });

  afterEach(async () => {
    if (savedGlobalHome === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = savedGlobalHome;
    await fs.remove(tmp);
  });

  it('writes rules, commands, skills and subagents for claudecode and cursor, demotes the root rule, and leaves the real home alone', async () => {
    const result = run();

    const at = (...p: string[]) => path.join(path.resolve(globalRoot), ...p);
    for (const expected of [
      at('.claude', 'rules', 'fx-rules--style.md'),
      at('.claude', 'rules', 'fx-rules--scoped.md'),
      at('.claude', 'rules', 'fx-rules--overview.md'), // root rule, demoted
      at('.claude', 'rules', 'thonnas-global-lib-registry.md'),
      at('.claude', 'commands', 'fx-plan.md'),
      at('.claude', 'skills', 'fx-skill', 'SKILL.md'),
      at('.claude', 'agents', 'fx-agent.md'),
      at('.cursor', 'commands', 'fx-plan.md'),
      at('.cursor', 'skills', 'fx-skill', 'SKILL.md'),
      at('.cursor', 'agents', 'fx-agent.md'),
    ]) {
      expect(await fs.pathExists(expected)).toBe(true);
    }
    // a root rule would have made rulesync write ~/.claude/CLAUDE.md whole (AC-4.1); Cursor gets no global rules (AC-3.10)
    expect(await fs.pathExists(at('.claude', 'CLAUDE.md'))).toBe(false);
    expect(await fs.pathExists(at('.cursor', 'rules'))).toBe(false);
    expect(result.warnings.some((w) => /root: true.*demoted/.test(w))).toBe(true);
    expect(result.warnings.some((w) => w.includes('Target "cursor" received no rules'))).toBe(true);

    // plan paths equal the files that actually appeared
    const written = await filesUnder(path.resolve(globalRoot), ['.thonnas']);
    expect(result.plan.map((e) => e.path).sort()).toEqual(written);

    expect(await realHomeSnapshot()).toBe(realBefore);
  });

  it('never replaces a hand-written ~/.claude/CLAUDE.md', async () => {
    const claudeMd = path.join(globalRoot, '.claude', 'CLAUDE.md');
    await fs.outputFile(claudeMd, '# my own instructions\n');

    run();

    expect(await fs.readFile(claudeMd, 'utf8')).toBe('# my own instructions\n');
  });

  it('flags files that already exist in the plan', async () => {
    const existing = path.join(globalRoot, '.claude', 'commands', 'fx-plan.md');
    await fs.outputFile(existing, 'user command');

    const result = run({ dryRun: true });

    const entry = result.plan.find((e) => e.path === path.resolve(existing));
    expect(entry).toMatchObject({ feature: 'commands', tool: 'claudecode', exists: true });
    expect(result.plan.find((e) => e.path.endsWith(path.join('.cursor', 'commands', 'fx-plan.md')))?.exists).toBe(false);
    expect(await fs.readFile(existing, 'utf8')).toBe('user command');
  });

  it('dry-run writes nothing outside the staging area and the staging dir is removed', async () => {
    run({ dryRun: true });

    expect(await filesUnder(path.resolve(globalRoot), ['.thonnas'])).toEqual([]);
    const tmpDir = path.join(globalRoot, '.thonnas', 'tmp');
    expect((await fs.pathExists(tmpDir)) ? await fs.readdir(tmpDir) : []).toEqual([]);
  });

  it('check mode reports no diff right after a real run (idempotent output)', async () => {
    run();

    expect(run({ check: true }).hasDiff).toBe(false);
  });

  it('honors a targets override', async () => {
    run({ targets: ['claudecode'] });

    expect(await fs.pathExists(path.join(globalRoot, '.claude', 'commands', 'fx-plan.md'))).toBe(true);
    expect(await fs.pathExists(path.join(globalRoot, '.cursor'))).toBe(false);
  });
});

