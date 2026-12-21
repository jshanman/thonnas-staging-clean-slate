/**
 * Consent gate and feature gating for the global sync (FEAT-017 Phase 3, AC-4.4 / AC-4.6).
 * No tool is verified for MCP, hooks or permissions yet, so these tests inject a verified set.
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { ensureGlobalFeatureConsent, gateFeatures, GlobalSyncPlanEntry, GlobalSyncRefusedError, runGlobalSync } from '../global-sync';
import { GLOBAL_VERIFIED_FEATURES } from '../rulesync-runner';
import { fakeRulesync } from './helpers/fake-rulesync';

const entry = (feature: GlobalSyncPlanEntry['feature'], owned = false): GlobalSyncPlanEntry => ({
  path: `/h/.claude/${feature}.json`, relative: `.claude/${feature}.json`, feature, tool: 'claudecode', exists: owned, owned, userEdited: false,
});

describe('ensureGlobalFeatureConsent', () => {
  it('needs no consent for rules, commands, skills or subagents', async () => {
    const result = await ensureGlobalFeatureConsent([entry('rules'), entry('commands')], { interactive: false });
    expect(result).toEqual({ granted: true, required: false });
  });

  it('asks interactively and honors yes and no', async () => {
    const confirm = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await ensureGlobalFeatureConsent([entry('mcp')], { interactive: true, confirm })).granted).toBe(true);
    const declined = await ensureGlobalFeatureConsent([entry('hooks')], { interactive: true, confirm });
    expect(declined).toMatchObject({ granted: false, required: true, reason: 'Declined.' });
    expect(confirm.mock.calls[0][0]).toMatch(/mcp.*every AI session on this machine/);
  });

  it('non-interactive without yes is refused; yes grants without prompting', async () => {
    const confirm = jest.fn();
    expect(await ensureGlobalFeatureConsent([entry('permissions')], { interactive: false, confirm })).toMatchObject({ granted: false, reason: expect.stringContaining('--yes') });
    expect((await ensureGlobalFeatureConsent([entry('permissions')], { interactive: false, yes: true, confirm })).granted).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('never prompts under --json or --quiet (defaults to non-interactive)', async () => {
    const confirm = jest.fn();
    expect((await ensureGlobalFeatureConsent([entry('mcp')], { json: true, confirm })).granted).toBe(false);
    expect((await ensureGlobalFeatureConsent([entry('mcp')], { quiet: true, confirm })).granted).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('needs no consent for entries thonnas already owns (removals and unchanged)', async () => {
    expect(await ensureGlobalFeatureConsent([entry('mcp', true)], { interactive: false })).toEqual({ granted: true, required: false });
  });
});

describe('gateFeatures', () => {
  it('allows only features verified for every requested target', () => {
    expect(gateFeatures(['rules', 'commands', 'mcp', 'hooks', 'permissions'], ['claudecode', 'cursor'])).toMatchObject({
      allowed: ['rules', 'commands'],
    });
    const verifiedForClaudeOnly = { claudecode: ['rules', 'mcp'], cursor: ['rules'] } as const;
    const gated = gateFeatures(['rules', 'mcp'], ['claudecode', 'cursor'], verifiedForClaudeOnly);
    expect(gated.allowed).toEqual(['rules']);
    expect(gated.warnings[0]).toMatch(/"mcp".*cursor.*replace entries you wrote yourself/);
    expect(gateFeatures(['mcp'], ['claudecode'], verifiedForClaudeOnly).allowed).toEqual(['mcp']);
  });

  it('refuses a target that is not verified', () => {
    expect(() => gateFeatures(['rules'], ['claudecode', 'windsurf'])).toThrow(GlobalSyncRefusedError);
  });

  it('lists no tool as verified for MCP, hooks or permissions (they replace user entries)', () => {
    for (const features of Object.values(GLOBAL_VERIFIED_FEATURES)) {
      expect(features).not.toEqual(expect.arrayContaining(['mcp']));
      expect(features).not.toEqual(expect.arrayContaining(['hooks']));
      expect(features).not.toEqual(expect.arrayContaining(['permissions']));
    }
  });
});

describe('runGlobalSync consent integration', () => {
  let tmp: string;
  let saved: string | undefined;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-consent-'));
    saved = process.env.THONNAS_GLOBAL_HOME;
    process.env.THONNAS_GLOBAL_HOME = tmp;
    delete process.env.HOME_DIR;
    const lib = path.join(tmp, '.thonnas', 'libs', 'sdk');
    await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: '@thonnas/sdk', version: '1.0.0', thonnas: { package_type: 'lib', key: 'sdk' } });
    await fs.outputFile(path.join(lib, '.rulesync', 'commands', 'plan.md'), 'plan');
  });

  afterEach(async () => {
    if (saved === undefined) delete process.env.THONNAS_GLOBAL_HOME;
    else process.env.THONNAS_GLOBAL_HOME = saved;
    await fs.remove(tmp);
  });

  it('an unverified risky feature stays refused even with --yes, while rules and commands still sync', async () => {
    const rs = fakeRulesync();

    const result = await runGlobalSync({ rulesyncGenerate: rs.generate as any, features: ['commands', 'hooks'], yes: true, quiet: true } as any);

    expect(result.features).toEqual(['commands']);
    expect(result.warnings.some((w) => w.includes('Feature "hooks"'))).toBe(true);
    for (const [options] of rs.generate.mock.calls) expect(options.features).toEqual(['commands']);
    expect(await fs.pathExists(path.join(tmp, '.claude', 'commands', 'plan.md'))).toBe(true);
  });

  it('with an injected verified set, declined consent skips the risky feature but keeps the rest', async () => {
    // a rulesync stand-in that also renders a hooks-like file when the hooks feature is requested
    const inner = fakeRulesync();
    const generate = jest.fn(async (options: Record<string, any>) => {
      const result = (await inner.generate(options)) as Record<string, any>;
      if ((options.features as string[]).includes('hooks')) {
        const rel = '.claude/agents/hook-like.md';
        if (!options.dryRun && !options.check) {
          await fs.outputFile(path.join(process.env.HOME_DIR as string, ...rel.split('/')), 'hook-like');
        }
        result.hooksPaths = [rel];
      }
      return result;
    });
    const confirm = jest.fn().mockResolvedValue(false);

    const result = await runGlobalSync({
      rulesyncGenerate: generate as any,
      features: ['commands', 'hooks'],
      verifiedFeatures: { claudecode: ['commands', 'hooks'] },
      targets: ['claudecode'],
      interactive: true,
      confirm,
      quiet: true,
    } as any);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.features).toEqual(['commands']);
    expect(await fs.pathExists(path.join(tmp, '.claude', 'agents', 'hook-like.md'))).toBe(false);
    expect(await fs.pathExists(path.join(tmp, '.claude', 'commands', 'plan.md'))).toBe(true);
    expect(result.consentRequired).toBe(true);
    expect(result.warnings.some((w) => w.includes('Skipped hooks: consent was not given'))).toBe(true);
  });
});

