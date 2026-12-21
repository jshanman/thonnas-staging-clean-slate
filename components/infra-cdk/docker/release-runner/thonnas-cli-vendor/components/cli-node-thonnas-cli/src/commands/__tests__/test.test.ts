/**
 * Test command unit tests — mirrors build.test.ts's mocking convention exactly
 */

import { TestCommand } from '../test';
import * as buildOrchestrator from '../../lib/build-orchestrator';

jest.mock('../../lib/build-orchestrator');
jest.mock('../../lib/logger');
const mockDiscoverTestableWithOptions = buildOrchestrator.discoverTestableWithOptions as jest.Mock;
const mockComputeBuildOrderForUnits = buildOrchestrator.computeBuildOrderForUnits as jest.Mock;
const mockRunTestScript = buildOrchestrator.runTestScript as jest.Mock;
const mockCollectResults = buildOrchestrator.collectResults as jest.Mock;

function mkUnit(componentKey: string, path: string, moduleAlias?: string): buildOrchestrator.BuildUnit {
  return {
    path,
    scriptPath: `${path}/scripts/test.sh`,
    componentKey,
    moduleAlias,
  };
}

describe('TestCommand', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.exitCode = undefined;
    mockDiscoverTestableWithOptions.mockResolvedValue([]);
    mockComputeBuildOrderForUnits.mockImplementation((x: unknown[]) => x);
    mockRunTestScript.mockResolvedValue({ status: 'success', durationMs: 100 });
  });

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('exits early when no testable units', async () => {
    mockDiscoverTestableWithOptions.mockResolvedValue([]);
    const cmd = new TestCommand({});
    await cmd.execute();
    expect(mockRunTestScript).not.toHaveBeenCalled();
  });

  it('passes --suite to runTestScript when provided', async () => {
    const unit = mkUnit('demo', '/project/components/demo');
    mockDiscoverTestableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockCollectResults.mockReturnValue({ total: 1, success: 1, failed: 0, skipped: 0, durationMs: 100, results: [] });
    const cmd = new TestCommand({ suite: 'unit' });
    await cmd.execute();
    expect(mockRunTestScript).toHaveBeenCalledWith(unit, expect.any(String), 'unit', expect.anything());
  });

  it('passes --journey/--grep through as extraArgs unchanged (AC-6.3)', async () => {
    const unit = mkUnit('demo', '/project/components/demo');
    mockDiscoverTestableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockCollectResults.mockReturnValue({ total: 1, success: 1, failed: 0, skipped: 0, durationMs: 100, results: [] });
    const cmd = new TestCommand({ extraArgs: ['--journey', 'a.b', '--grep', 'login'] });
    await cmd.execute();
    expect(mockRunTestScript).toHaveBeenCalledWith(
      unit,
      expect.any(String),
      undefined,
      expect.objectContaining({ extraArgs: ['--journey', 'a.b', '--grep', 'login'] }),
    );
  });

  it('sets process.exitCode = 1 when a script fails', async () => {
    const unit = mkUnit('demo', '/project/components/demo');
    mockDiscoverTestableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockRunTestScript.mockResolvedValue({ status: 'failed', durationMs: 0, error: 'Script failed' });
    mockCollectResults.mockReturnValue({
      total: 1,
      success: 0,
      failed: 1,
      skipped: 0,
      durationMs: 0,
      results: [],
    });
    const cmd = new TestCommand({});
    await cmd.execute();
    expect(process.exitCode).toBe(1);
  });

  it('continues on error when --continue-on-error, reporting a mixed result (L-6)', async () => {
    const u1 = mkUnit('a', '/project/components/a');
    const u2 = mkUnit('b', '/project/components/b');
    mockDiscoverTestableWithOptions.mockResolvedValue([u1, u2]);
    mockComputeBuildOrderForUnits.mockReturnValue([u1, u2]);
    mockRunTestScript
      .mockResolvedValueOnce({ status: 'failed', durationMs: 50, error: 'err' })
      .mockResolvedValueOnce({ status: 'success', durationMs: 100 });
    mockCollectResults.mockReturnValue({
      total: 2,
      success: 1,
      failed: 1,
      skipped: 0,
      durationMs: 150,
      results: [
        { componentKey: 'a', status: 'failed', durationMs: 50, error: 'err', path: u1.path },
        { componentKey: 'b', status: 'success', durationMs: 100, path: u2.path },
      ],
    });
    const cmd = new TestCommand({ continueOnError: true });
    await cmd.execute();
    expect(mockRunTestScript).toHaveBeenCalledTimes(2);
    expect(process.exitCode).toBe(1);
  });

  it('calls discoverTestableWithOptions with --component/--module/--skip-if-missing', async () => {
    mockDiscoverTestableWithOptions.mockResolvedValue([]);
    const cmd = new TestCommand({ component: 'api-nest', skipIfMissing: true });
    await cmd.execute();
    expect(mockDiscoverTestableWithOptions).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ componentKey: 'api-nest', skipIfMissing: true }),
    );
  });

  it('rejects combining --lib with --component', async () => {
    const cmd = new TestCommand({ lib: 'fake-lib', component: 'api-nest' });
    await expect(cmd.execute()).rejects.toThrow('--lib cannot be combined with --component or --module');
  });
});

