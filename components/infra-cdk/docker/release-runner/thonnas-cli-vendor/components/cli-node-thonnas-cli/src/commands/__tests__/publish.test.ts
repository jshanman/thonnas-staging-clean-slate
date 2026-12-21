/**
 * PublishCommand unit tests
 */

import { PublishCommand, PublishOptions } from '../publish';
import { GlobalOptions } from '../../lib/types';

jest.mock('fs-extra');
jest.mock('../../lib/mode-guard');
jest.mock('../../lib/auth-token-resolver');
jest.mock('../../lib/registry-client', () => {
  const actual = jest.requireActual('../../lib/registry-client');
  return {
    ...actual,
    RegistryClient: jest.fn().mockImplementation(() => ({
      publishPackage: jest.fn(),
    })),
  };
});
jest.mock('../../lib/config-manager');
jest.mock('../../lib/output-formatter');
jest.mock('../../lib/logger');
jest.mock('../../lib/git-validator');
jest.mock('../../lib/lock-manager');
jest.mock('../../lib/namespace-ownership-client');

import * as fs from 'fs-extra';
import * as nodeFs from 'fs';
import * as os from 'os';
import * as nodePath from 'path';
import * as tar from 'tar';
import { ModeGuard } from '../../lib/mode-guard';
import { AuthTokenResolver } from '../../lib/auth-token-resolver';
import { RegistryClient, RegistryError } from '../../lib/registry-client';
import { ConfigManager } from '../../lib/config-manager';
import { OutputFormatter } from '../../lib/output-formatter';
import { fetchOwnedScopes } from '../../lib/namespace-ownership-client';

const mockedFs = fs as jest.Mocked<typeof fs>;
const MockedModeGuard = ModeGuard as jest.MockedClass<typeof ModeGuard>;
const MockedAuthTokenResolver = AuthTokenResolver as jest.Mocked<typeof AuthTokenResolver>;
const MockedRegistryClient = RegistryClient as jest.MockedClass<typeof RegistryClient>;
const mockedConfigManager = ConfigManager as jest.Mocked<typeof ConfigManager>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

describe('PublishCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };
  const tarballPath = 'dist/api-nest-1.0.0.tgz';

  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;

    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (MockedAuthTokenResolver.requireToken as jest.Mock).mockResolvedValue('test-jwt-token');

    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('.tgz')) return true;
      if (s.endsWith('.meta.json')) return true;
      return false;
    });

    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue({
      name: 'api-nest',
      version: '1.0.0',
      scope: 'thonnas',
    });

    (fetchOwnedScopes as jest.Mock).mockResolvedValue({ status: 'unreachable', reason: 'not signed in' });
    (mockedConfigManager.getPreference as jest.Mock).mockResolvedValue('http://localhost:3003');

    MockedRegistryClient.prototype.publishPackage = jest.fn().mockResolvedValue({
      ok: true,
      package: '@thonnas/api-nest',
      version: '1.0.0',
      registryUrl: 'http://localhost:3003/registry/@thonnas%2Fapi-nest',
    });
  });

  it('should reject when not in workspace mode (AC-WS-7.7)', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Workspace mode required')
    );

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await expect(cmd.execute()).rejects.toThrow('Workspace mode required');
  });

  it('skips workspace mode when registry URL and token env are set', async () => {
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockRejectedValue(
      new Error('Workspace mode required')
    );
    const prevUrl = process.env.THONNAS_REGISTRY_URL;
    const prevToken = process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    process.env.THONNAS_REGISTRY_URL = 'http://beta.marketplace.example';
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'ci-token';
    try {
      const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
      await cmd.execute();
      expect(MockedModeGuard.prototype.requireWorkspaceMode).not.toHaveBeenCalled();
    } finally {
      if (prevUrl === undefined) delete process.env.THONNAS_REGISTRY_URL;
      else process.env.THONNAS_REGISTRY_URL = prevUrl;
      if (prevToken === undefined) delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
      else process.env.THONNAS_REGISTRY_AUTH_TOKEN = prevToken;
    }
  });


  it('should reject when no auth token available (AC-WS-7.5)', async () => {
    (MockedAuthTokenResolver.requireToken as jest.Mock).mockRejectedValue(
      new Error('Authentication required. Run `thonnas login` to authenticate.')
    );

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await expect(cmd.execute()).rejects.toThrow(/thonnas login/);
  });

  it('should reject when tarball file does not exist', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('.tgz')) return false;
      return false;
    });

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('Tarball not found'));
  });

  it('should reject when file is not a .tgz', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(true);
    const cmd = new PublishCommand(defaultOpts, 'dist/api-nest-1.0.0.zip', { yes: true });
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('Invalid file type'));
  });

  it('should publish successfully and display result (AC-WS-7.4)', async () => {
    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
    expect(process.exitCode).not.toBe(1);
  });

  it('should handle 409 version conflict with clear message (AC-WS-7.6)', async () => {
    MockedRegistryClient.prototype.publishPackage = jest.fn().mockRejectedValue(
      new RegistryError('Version 1.0.0 already exists for @thonnas/api-nest.', 409, '@thonnas/api-nest')
    );

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('already exists'));
  });

  it('should skip confirmation with --yes flag (AC-AI-1.1)', async () => {
    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
  });

  it('should output JSON on success with --json flag (AC-AI-1.2)', async () => {
    const jsonOpts: GlobalOptions = { yes: true, json: true };
    const cmd = new PublishCommand(jsonOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(mockedOutput.success).toHaveBeenCalledWith(
      'Package published successfully',
      expect.objectContaining({
        package: '@thonnas/api-nest',
        version: '1.0.0',
      })
    );
  });

  it('should suppress output with --quiet flag (AC-AI-1.5)', async () => {
    const quietOpts: GlobalOptions = { yes: true, quiet: true };
    const cmd = new PublishCommand(quietOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
    expect(mockedOutput.success).not.toHaveBeenCalled();
  });

  // @intent T-8.14 (Phase 8) -- surface the real resulting approval state to the user instead
  // of leaving a publisher-role user with no way to know their package is pending review.
  describe('listingState (Phase 8)', () => {
    it('prints "pending approval" when listingState is installable', async () => {
      MockedRegistryClient.prototype.publishPackage = jest.fn().mockResolvedValue({
        ok: true,
        package: '@thonnas/api-nest',
        version: '1.0.0',
        registryUrl: 'http://localhost:3003/registry/@thonnas%2Fapi-nest',
        listingState: 'installable',
      });

      const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
      await cmd.execute();

      expect(mockedOutput.success).toHaveBeenCalledWith('Published @thonnas/api-nest@1.0.0');
      // @intent Logger is mocked at module level -- import it to assert on the mocked instance
      const { Logger } = jest.requireMock('../../lib/logger');
      expect(Logger.info).toHaveBeenCalledWith('  Status: pending approval');
    });

    it('prints "published" when listingState is listed', async () => {
      MockedRegistryClient.prototype.publishPackage = jest.fn().mockResolvedValue({
        ok: true,
        package: '@thonnas/api-nest',
        version: '1.0.0',
        registryUrl: 'http://localhost:3003/registry/@thonnas%2Fapi-nest',
        listingState: 'listed',
      });

      const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
      await cmd.execute();

      const { Logger } = jest.requireMock('../../lib/logger');
      expect(Logger.info).toHaveBeenCalledWith('  Status: published');
    });

    it('prints no status line when listingState is absent (older/other registry)', async () => {
      // @intent default mock in beforeEach already omits listingState entirely
      const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
      await cmd.execute();

      const { Logger } = jest.requireMock('../../lib/logger');
      expect(Logger.info).not.toHaveBeenCalledWith(expect.stringContaining('Status:'));
    });

    it('includes listingState in --json output when present', async () => {
      MockedRegistryClient.prototype.publishPackage = jest.fn().mockResolvedValue({
        ok: true,
        package: '@thonnas/api-nest',
        version: '1.0.0',
        registryUrl: 'http://localhost:3003/registry/@thonnas%2Fapi-nest',
        listingState: 'installable',
      });
      const jsonOpts: GlobalOptions = { yes: true, json: true };

      const cmd = new PublishCommand(jsonOpts, tarballPath, { yes: true });
      await cmd.execute();

      expect(mockedOutput.success).toHaveBeenCalledWith(
        'Package published successfully',
        expect.objectContaining({ listingState: 'installable' })
      );
    });
  });

  it('should set exit code 0 on success and 1 on failure (AC-AI-1.3)', async () => {
    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();
    expect(process.exitCode).not.toBe(1);

    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    MockedModeGuard.prototype.requireWorkspaceMode = jest.fn().mockResolvedValue(undefined);
    (MockedAuthTokenResolver.requireToken as jest.Mock).mockResolvedValue('test-jwt');
    (mockedFs.pathExists as unknown as jest.Mock).mockResolvedValue(false);

    const cmd2 = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd2.execute();
    expect(process.exitCode).toBe(1);
  });

  it('should read .meta.json sidecar when available', async () => {
    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(mockedFs.readJson).toHaveBeenCalled();
    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
  });

  it('refuses a tarball with no sidecar: the filename carries no scope and there is no default (AC-4.6)', async () => {
    (mockedFs.pathExists as unknown as jest.Mock).mockImplementation(async (p: string) => String(p).endsWith('.tgz'));

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(MockedRegistryClient.prototype.publishPackage).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('scope is unknown'));
  });

  it('refuses an unscoped sidecar name without a scope field (AC-4.6)', async () => {
    (mockedFs.readJson as unknown as jest.Mock).mockResolvedValue({ name: 'api-nest', version: '1.0.0' });
    await new PublishCommand(defaultOpts, tarballPath, { yes: true }).execute();
    expect(MockedRegistryClient.prototype.publishPackage).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('@scope/name'));
  });

  it('stops before upload when the signed-in developer does not own the scope (AC-4.2)', async () => {
    (MockedAuthTokenResolver.resolveToken as jest.Mock).mockResolvedValue('t');
    (fetchOwnedScopes as jest.Mock).mockResolvedValue({ status: 'ok', scopes: ['acme'] });
    await new PublishCommand(defaultOpts, tarballPath, { yes: true }).execute();
    expect(MockedRegistryClient.prototype.publishPackage).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('do not own the namespace @thonnas'));
  });

  it('publishes an owned scope (AC-4.2)', async () => {
    (MockedAuthTokenResolver.resolveToken as jest.Mock).mockResolvedValue('t');
    (fetchOwnedScopes as jest.Mock).mockResolvedValue({ status: 'ok', scopes: ['thonnas'] });
    await new PublishCommand(defaultOpts, tarballPath, { yes: true }).execute();
    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
  });

  it('continues when ownership cannot be checked, and the server decides (AC-4.3)', async () => {
    (MockedAuthTokenResolver.resolveToken as jest.Mock).mockResolvedValue('t');
    (fetchOwnedScopes as jest.Mock).mockResolvedValue({ status: 'unreachable', reason: 'timeout' });
    await new PublishCommand(defaultOpts, tarballPath, { yes: true }).execute();
    expect(MockedRegistryClient.prototype.publishPackage).toHaveBeenCalled();
  });

  it('prints the namespace refusal from the marketplace as it is (AC-4.2)', async () => {
    MockedRegistryClient.prototype.publishPackage = jest.fn().mockRejectedValue(
      new RegistryError('You do not own the namespace @thonnas, so @thonnas/api-nest was not published.', 403, '@thonnas/api-nest', 'namespace_not_owned')
    );
    await new PublishCommand(defaultOpts, tarballPath, { yes: true }).execute();
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('do not own the namespace'));
    expect(mockedOutput.error).not.toHaveBeenCalledWith(expect.stringContaining('Authentication failed'));
  });

  it('stops when the package.json inside the tarball names another scope (AC-4.4)', async () => {
    const dir = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'pub-scope-'));
    try {
      nodeFs.mkdirSync(nodePath.join(dir, 'api-nest-1.0.0'));
      nodeFs.writeFileSync(nodePath.join(dir, 'api-nest-1.0.0', 'package.json'), JSON.stringify({ name: '@other/api-nest', version: '1.0.0' }));
      const tgz = nodePath.join(dir, 'api-nest-1.0.0.tgz');
      await tar.c({ gzip: true, file: tgz, cwd: dir }, ['api-nest-1.0.0']);
      await new PublishCommand(defaultOpts, tgz, { yes: true }).execute();
      expect(MockedRegistryClient.prototype.publishPackage).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
      const msg = (mockedOutput.error as jest.Mock).mock.calls[0][0] as string;
      expect(msg).toContain('@thonnas/api-nest');
      expect(msg).toContain('@other/api-nest');
    } finally {
      nodeFs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('should handle auth error from RegistryClient (AC-WS-7.5)', async () => {
    MockedRegistryClient.prototype.publishPackage = jest.fn().mockRejectedValue(
      new RegistryError('Token expired or invalid. Run `thonnas login`.', 401)
    );

    const cmd = new PublishCommand(defaultOpts, tarballPath, { yes: true });
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('thonnas login'));
  });
});

