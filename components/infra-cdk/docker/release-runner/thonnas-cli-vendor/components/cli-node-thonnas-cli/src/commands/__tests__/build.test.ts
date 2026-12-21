/**
 * Build command unit tests
 */

import { BuildCommand } from '../build';
import * as buildOrchestrator from '../../lib/build-orchestrator';

jest.mock('../../lib/build-orchestrator');
jest.mock('../../lib/logger');
const mockDiscoverBuildableWithOptions = buildOrchestrator.discoverBuildableWithOptions as jest.Mock;
const mockComputeBuildOrderForUnits = buildOrchestrator.computeBuildOrderForUnits as jest.Mock;
const mockRunBuildScript = buildOrchestrator.runBuildScript as jest.Mock;
const mockCollectResults = buildOrchestrator.collectResults as jest.Mock;

function mkUnit(componentKey: string, path: string, moduleAlias?: string): buildOrchestrator.BuildUnit {
  return {
    path,
    scriptPath: `${path}/scripts/build.sh`,
    componentKey,
    moduleAlias,
  };
}

describe('BuildCommand', () => {
  const originalThonnasEnv = process.env.THONNAS_ENV;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.THONNAS_ENV;
    mockDiscoverBuildableWithOptions.mockResolvedValue([]);
    mockComputeBuildOrderForUnits.mockImplementation((x: unknown[]) => x);
    mockRunBuildScript.mockResolvedValue({ status: 'success', durationMs: 100 });
  });

  afterEach(() => {
    // @intent Restore THONNAS_ENV so beta CI does not leak into later suites
    if (originalThonnasEnv === undefined) {
      delete process.env.THONNAS_ENV;
    } else {
      process.env.THONNAS_ENV = originalThonnasEnv;
    }
  });

  it('exits early when no buildable units', async () => {
    mockDiscoverBuildableWithOptions.mockResolvedValue([]);
    const cmd = new BuildCommand({});
    await cmd.execute();
    expect(mockRunBuildScript).not.toHaveBeenCalled();
  });

  it('fails when runBuildScript returns failed', async () => {
    const unit = mkUnit('config-thonnas', '/c/components/config-thonnas');
    mockDiscoverBuildableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockRunBuildScript.mockResolvedValue({
      status: 'failed',
      durationMs: 0,
      error: 'Script failed',
    });
    mockCollectResults.mockReturnValue({
      total: 1,
      success: 0,
      failed: 1,
      skipped: 0,
      durationMs: 0,
      results: [],
    });
    const cmd = new BuildCommand({});
    await cmd.execute();
    expect(process.exitCode).toBe(1);
    expect(mockRunBuildScript).toHaveBeenCalledWith(unit, expect.any(String), 'development', expect.anything());
  });

  it('executes runBuildScript for discovered units', async () => {
    const unit = mkUnit('config-thonnas', '/project/components/config-thonnas');
    mockDiscoverBuildableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockRunBuildScript.mockResolvedValue({ status: 'success', durationMs: 150 });
    mockCollectResults.mockReturnValue({
      total: 1,
      success: 1,
      failed: 0,
      skipped: 0,
      durationMs: 150,
      results: [{ componentKey: 'config-thonnas', status: 'success', durationMs: 150, path: unit.path }],
    });
    const cmd = new BuildCommand({});
    await cmd.execute();
    expect(mockRunBuildScript).toHaveBeenCalledWith(unit, expect.any(String), 'development', expect.anything());
  });

  it('passes --env to runBuildScript when provided', async () => {
    const unit = mkUnit('infra-docker', '/project/components/infra-docker');
    mockDiscoverBuildableWithOptions.mockResolvedValue([unit]);
    mockComputeBuildOrderForUnits.mockReturnValue([unit]);
    mockRunBuildScript.mockResolvedValue({ status: 'success', durationMs: 100 });
    mockCollectResults.mockReturnValue({
      total: 1,
      success: 1,
      failed: 0,
      skipped: 0,
      durationMs: 100,
      results: [{ componentKey: 'infra-docker', status: 'success', durationMs: 100, path: unit.path }],
    });
    const cmd = new BuildCommand({ env: 'beta' });
    await cmd.execute();
    expect(mockRunBuildScript).toHaveBeenCalledWith(unit, expect.any(String), 'beta', expect.anything());
  });

  it('continues on error when --continue-on-error', async () => {
    const u1 = mkUnit('a', '/project/components/a');
    const u2 = mkUnit('b', '/project/components/b');
    mockDiscoverBuildableWithOptions.mockResolvedValue([u1, u2]);
    mockComputeBuildOrderForUnits.mockReturnValue([u1, u2]);
    mockRunBuildScript
      .mockResolvedValueOnce({ status: 'failed', durationMs: 50, error: 'err' })
      .mockResolvedValueOnce({ status: 'success', durationMs: 100 });
    mockCollectResults.mockReturnValue({
      total: 2,
      success: 1,
      failed: 1,
      skipped: 0,
      durationMs: 150,
      results: [],
    });
    const cmd = new BuildCommand({ continueOnError: true });
    await cmd.execute();
    expect(mockRunBuildScript).toHaveBeenCalledTimes(2);
  });

  it('calls discoverBuildableWithOptions with --component and --skip-if-missing', async () => {
    mockDiscoverBuildableWithOptions.mockResolvedValue([]);
    const cmd = new BuildCommand({ component: 'api-nest', skipIfMissing: true });
    await cmd.execute();
    expect(mockDiscoverBuildableWithOptions).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ componentKey: 'api-nest', skipIfMissing: true }),
    );
  });

  it('calls discoverBuildableWithOptions with --lib', async () => {
    mockDiscoverBuildableWithOptions.mockResolvedValue([]);
    const cmd = new BuildCommand({ lib: 'fake-lib', skipIfMissing: true });
    await cmd.execute();
    expect(mockDiscoverBuildableWithOptions).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ libKey: 'fake-lib', skipIfMissing: true }),
    );
  });
});

