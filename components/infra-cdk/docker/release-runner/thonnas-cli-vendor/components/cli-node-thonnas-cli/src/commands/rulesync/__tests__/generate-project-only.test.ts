/**
 * The other AI sync entry points stay project-only (FEAT-017 Phase 4): `rulesync generate`, install and setup
 * never apply machine-wide libs to ~/.claude and ~/.cursor.
 */
import * as fs from 'fs-extra';
import * as path from 'path';

jest.mock('../../../lib/ai-sync/ai-sync-passes', () => ({
  ...jest.requireActual('../../../lib/ai-sync/ai-sync-passes'),
  runAiSyncPasses: jest.fn(),
}));

import { RulesyncGenerateCommand } from '../generate';
import { runAiSyncPasses } from '../../../lib/ai-sync/ai-sync-passes';

describe('project-only AI sync entry points', () => {
  it('`rulesync generate` disables the global pass', async () => {
    (runAiSyncPasses as jest.Mock).mockResolvedValue({
      project: { status: 'skipped', reason: 'x' },
      global: { status: 'skipped', reason: 'y' },
      notices: [], warnings: [], nothingToSync: true, failed: false, checkFailed: false, projectRoot: null,
    });
    jest.spyOn(console, 'info').mockImplementation(() => undefined);

    await new RulesyncGenerateCommand({ projectRoot: '/p' } as any, { targets: 'agentsmd' }).execute();

    expect(runAiSyncPasses).toHaveBeenCalledWith(expect.objectContaining({ noGlobal: true }));
    jest.restoreAllMocks();
  });

  it.each(['install.ts', 'setup.ts'])('%s keeps calling the project-only runner for its quiet sync', async (file) => {
    const source = await fs.readFile(path.join(__dirname, '..', '..', file), 'utf8');
    expect(source).toContain('runAiRulesync');
    expect(source).not.toContain('runAiSyncPasses');
    expect(source).not.toContain('runGlobalSync');
  });
});

