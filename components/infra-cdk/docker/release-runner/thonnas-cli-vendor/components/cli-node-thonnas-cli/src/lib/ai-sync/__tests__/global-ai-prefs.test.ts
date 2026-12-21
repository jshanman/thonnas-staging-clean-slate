/**
 * User-level preferences for the global AI pass (FEAT-017 Phase 4, AC-6.4).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { readGlobalAiPrefs } from '../global-ai-prefs';

describe('readGlobalAiPrefs', () => {
  let home: string;
  const file = () => path.join(home, '.thonnas', 'preferences', 'thonnas-cli.json');

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-global-prefs-'));
  });

  afterEach(async () => {
    await fs.remove(home);
  });

  it('returns defaults and creates nothing when there is no preference file', async () => {
    expect(await readGlobalAiPrefs(home)).toEqual({ warnings: [] });
    expect(await fs.pathExists(path.join(home, '.thonnas'))).toBe(false);
  });

  it('reads ai.global.enabled and a target list', async () => {
    await fs.outputJson(file(), { ai: { global: { enabled: false, targets: ['claudecode'] } } });
    expect(await readGlobalAiPrefs(home)).toEqual({ enabled: false, targets: ['claudecode'], warnings: [] });
  });

  it('accepts a comma-separated target string as `pref set` stores it', async () => {
    await fs.outputJson(file(), { ai: { global: { targets: 'claudecode, cursor' } } });
    expect((await readGlobalAiPrefs(home)).targets).toEqual(['claudecode', 'cursor']);
  });

  it('warns and falls back to the default for invalid values', async () => {
    await fs.outputJson(file(), { ai: { global: { enabled: 'maybe', targets: 42 } } });

    const result = await readGlobalAiPrefs(home);

    expect(result.enabled).toBeUndefined();
    expect(result.targets).toBeUndefined();
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toMatch(/ai\.global\.enabled/);
    expect(result.warnings[1]).toMatch(/ai\.global\.targets/);
  });

  it('ignores an unreadable preference file with a warning', async () => {
    await fs.outputFile(file(), '{ not json');
    const result = await readGlobalAiPrefs(home);
    expect(result.enabled).toBeUndefined();
    expect(result.warnings[0]).toMatch(/Ignoring the user-level preferences/);
  });

  it('has no features preference (nothing can be enabled safely yet)', async () => {
    await fs.outputJson(file(), { ai: { global: { features: ['mcp'] } } });
    expect(await readGlobalAiPrefs(home)).toEqual({ warnings: [] });
  });
});

