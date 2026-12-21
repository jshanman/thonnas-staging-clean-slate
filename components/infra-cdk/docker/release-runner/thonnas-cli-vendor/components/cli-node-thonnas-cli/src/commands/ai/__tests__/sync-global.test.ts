/**
 * `AiSyncCommand` with the global pass (FEAT-017 Phase 4): output shape, exit codes, flags. The passes are mocked.
 */
jest.mock('../../../lib/ai-sync/ai-sync-passes', () => ({
  ...jest.requireActual('../../../lib/ai-sync/ai-sync-passes'),
  runAiSyncPasses: jest.fn(),
}));

import { AiSyncCommand } from '../sync';
import { runAiSyncPasses } from '../../../lib/ai-sync/ai-sync-passes';
import { ThonnasError } from '../../../lib/errors';

const mockedPasses = runAiSyncPasses as jest.Mock;

const projectOk = {
  status: 'ok',
  result: {
    targets: ['agentsmd', 'cursor'],
    aggregation: {
      sources: [{ kind: 'lib', name: 'sdk', path: '/p/.thonnas/libs/sdk' }],
      warnings: ['project warning'],
    },
    rulesync: { rulesCount: 3, commandsCount: 2, subagentsCount: 1, skillsCount: 1 },
  },
};
const globalOk = {
  status: 'ok',
  result: {
    status: 'complete',
    targets: ['claudecode', 'cursor'],
    features: ['rules', 'commands', 'skills', 'subagents'],
    files: [{ relative: '.claude/commands/a.md', feature: 'commands', tool: 'claudecode', action: 'create' }],
    backups: [{ path: '.claude/commands/b.md', backup: '/h/.thonnas/backups/x/b.md' }],
    cleaned: ['.claude/commands/old.md'],
    keptEdited: [],
    warnings: ['global warning'],
    excludedLibs: [{ key: 'dup', reason: 'project-copy-wins' }],
  },
};
const passes = (over: Record<string, unknown> = {}) => ({
  project: projectOk,
  global: globalOk,
  notices: ['Also applied 1 machine-wide lib to your home; use --no-global to skip.'],
  warnings: ['project warning', 'global warning'],
  nothingToSync: false,
  failed: false,
  checkFailed: false,
  projectRoot: '/p',
  ...over,
});

describe('AiSyncCommand with the global pass', () => {
  let logSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;
  let savedExitCode: number | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    savedExitCode = process.exitCode as number | undefined;
    process.exitCode = undefined;
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);
    mockedPasses.mockResolvedValue(passes());
  });

  afterEach(() => {
    logSpy.mockRestore();
    infoSpy.mockRestore();
    process.exitCode = savedExitCode;
  });

  const jsonOf = () => JSON.parse(logSpy.mock.calls.map((c) => c[0]).filter((l) => String(l).startsWith('{')).pop());
  const allOutput = () => [...logSpy.mock.calls, ...infoSpy.mock.calls].map((c) => c.join(' ')).join('\n');

  it('passes the flags and the discovered project to the orchestrator', async () => {
    await new AiSyncCommand({ projectRoot: '/p', dryRun: true, yes: true } as any, { noGlobal: true, targets: 'agentsmd,cursor', check: true } as any).execute();

    expect(mockedPasses).toHaveBeenCalledWith(expect.objectContaining({
      projectRoot: '/p', noGlobal: true, dryRun: true, check: true, yes: true, targets: ['agentsmd', 'cursor'],
    }));
  });

  it('--json keeps the project fields and adds a separate global object (AC-3.6)', async () => {
    await new AiSyncCommand({ projectRoot: '/p', json: true } as any, {}).execute();

    const json = jsonOf();
    expect(json).toMatchObject({
      ok: true,
      projectRoot: '/p',
      targets: ['agentsmd', 'cursor'],
      sources: [{ kind: 'lib', name: 'sdk', path: '/p/.thonnas/libs/sdk' }],
      counts: { rules: 3, commands: 2, subagents: 1, skills: 1 },
    });
    expect(json.global).toMatchObject({
      status: 'complete',
      targets: ['claudecode', 'cursor'],
      files: [{ relative: '.claude/commands/a.md', action: 'create' }],
      backups: [{ path: '.claude/commands/b.md' }],
      cleaned: ['.claude/commands/old.md'],
      excludedLibs: [{ key: 'dup' }],
    });
    expect(json.passes).toEqual({ project: { status: 'ok' }, global: { status: 'ok' } });
    expect(json.warnings).toEqual(['project warning', 'global warning']);
    expect(process.exitCode).toBeUndefined();
  });

  it('--json when the project pass did not run: null root, empty arrays, zero counts (AC-3.2)', async () => {
    mockedPasses.mockResolvedValue(passes({
      project: { status: 'skipped', reason: 'not inside a thonnas project' },
      projectRoot: null,
      warnings: ['global warning'],
    }));

    await new AiSyncCommand({ projectRoot: undefined, json: true } as any, {}).execute();

    expect(jsonOf()).toMatchObject({
      ok: true, projectRoot: null, targets: [], sources: [], counts: { rules: 0, commands: 0, subagents: 0, skills: 0 },
      passes: { project: { status: 'skipped', reason: 'not inside a thonnas project' } },
    });
  });

  it('a failed pass makes ok false, lists the errors and sets exit code 1 while the other pass is still reported (AC-3.7)', async () => {
    mockedPasses.mockResolvedValue(passes({ project: { status: 'failed', error: 'rulesync exploded' }, failed: true }));

    await new AiSyncCommand({ projectRoot: '/p', json: true } as any, {}).execute();

    const json = jsonOf();
    expect(json.ok).toBe(false);
    expect(json.errors).toEqual([{ pass: 'project', error: 'rulesync exploded' }]);
    expect(json.global.status).toBe('complete');
    expect(process.exitCode).toBe(1);
  });

  it('--check with an out-of-date global output exits non-zero (AC-6.2)', async () => {
    mockedPasses.mockResolvedValue(passes({ checkFailed: true }));
    await new AiSyncCommand({ projectRoot: '/p', json: true } as any, { check: true }).execute();
    expect(process.exitCode).toBe(1);
  });

  it('text output: global progress, each notice and warning once, exit code 0 (AC-3.9, AC-6.3)', async () => {
    await new AiSyncCommand({ projectRoot: '/p' } as any, {}).execute();

    const out = allOutput();
    expect(out).toMatch(/Global AI sync/);
    expect(out).toMatch(/1 file/);
    expect(out.match(/Also applied 1 machine-wide lib/g)).toHaveLength(1);
    expect(process.exitCode).toBeUndefined();
  });

  it('--quiet suppresses the progress and the home notice', async () => {
    await new AiSyncCommand({ projectRoot: '/p', quiet: true } as any, {}).execute();
    expect(allOutput()).not.toMatch(/Also applied|Global AI sync/);
  });

  it('prints the nothing-to-sync message with the install pointer and exits 0 (AC-3.8)', async () => {
    mockedPasses.mockResolvedValue(passes({
      project: { status: 'skipped', reason: 'not inside a thonnas project' },
      global: { status: 'skipped', reason: 'no machine-wide libs' },
      nothingToSync: true,
      notices: ['Nothing to sync: you are not inside a thonnas project and no machine-wide libs are installed. Install one with `thonnas install <lib> -g`.'],
      warnings: [],
      projectRoot: null,
    }));

    await new AiSyncCommand({ projectRoot: undefined } as any, {}).execute();

    expect(allOutput()).toMatch(/Nothing to sync.*thonnas install <lib> -g/s);
    expect(process.exitCode).toBeUndefined();
  });

  it('a usage error from the orchestrator propagates with its exit code', async () => {
    mockedPasses.mockRejectedValue(new ThonnasError('--no-global and --global-only cannot be combined', 2));
    await expect(new AiSyncCommand({ projectRoot: '/p' } as any, { noGlobal: true, globalOnly: true } as any).execute()).rejects.toMatchObject({ exitCode: 2 });
  });
});

