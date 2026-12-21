/**
 * Integration tests for thonnas setup: --ni and AI workflow sync (AC-4.3, AC-4.6).
 * Path normalization in assertions per L-1.
 */

import { TestWorkspace } from '../helpers/test-workspace';

const mockRunAiRulesync = jest.fn().mockResolvedValue({
  aggregation: { sources: [], warnings: [] },
  rulesync: {},
});

jest.mock('../../src/lib/ai-sync/rulesync-runner', () => ({
  runAiRulesync: mockRunAiRulesync,
}));

jest.mock('../../src/lib/mode-guard', () => ({
  ModeGuard: jest.fn().mockImplementation(() => ({
    requireWorkspaceMode: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('../../src/lib/config-manager', () => ({
  ConfigManager: {
    loadPreferences: jest.fn().mockResolvedValue({ ai: { providers: {} } }),
    setNestedPreference: jest.fn().mockResolvedValue(undefined),
  },
}));

import { ConfigManager } from '../../src/lib/config-manager';
import { SetupCommand } from '../../src/commands/setup';

const mockSetNestedPreference = ConfigManager.setNestedPreference as jest.Mock;

describe('Setup command integration', () => {
  let workspace: TestWorkspace;
  let testDir: string;

  beforeEach(async () => {
    workspace = await TestWorkspace.create({ withGit: true });
    testDir = workspace.path;
    mockSetNestedPreference.mockClear();
    mockRunAiRulesync.mockClear();
  });

  afterEach(async () => {
    await workspace.cleanup();
  });

  it('runs AI workflow sync and never writes CLI-internal ai.providers preferences', async () => {
    const cmd = new SetupCommand({
      projectRoot: testDir,
    });
    await cmd.execute();
    expect(mockRunAiRulesync).toHaveBeenCalledWith(expect.objectContaining({ projectRoot: testDir }));
    // no explicit targets: the runner's defaults apply (agentsmd, cursor, claudecode)
    expect(mockRunAiRulesync.mock.calls[0][0]).not.toHaveProperty('targets');
    const aiCalls = mockSetNestedPreference.mock.calls.filter(
      (c: unknown[]) => c[0] === 'ai.providers',
    );
    expect(aiCalls).toHaveLength(0);
  });

  it('with --ni and no units completes without error', async () => {
    const cmd = new SetupCommand({
      projectRoot: testDir,
      ni: true,
    });
    await expect(cmd.execute()).resolves.not.toThrow();
  });
});

