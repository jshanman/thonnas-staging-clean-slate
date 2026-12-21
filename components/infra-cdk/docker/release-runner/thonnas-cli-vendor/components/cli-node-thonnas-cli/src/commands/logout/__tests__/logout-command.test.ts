/**
 * Unit tests for the logout command.
 */

jest.mock('../../../lib/config-manager', () => ({
  ConfigManager: {
    removeLegacyRegistryAuthToken: jest.fn().mockResolvedValue(false),
  },
}));

jest.mock('../../../lib/auth-token-store', () => ({
  AuthTokenStore: {
    clearToken: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../../lib/cli-params/params-store', () => ({
  ParamsStore: { clear: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../../lib/output-formatter', () => ({
  OutputFormatter: {
    success: jest.fn(),
    error: jest.fn(),
  },
}));

import { Command } from 'commander';
import { AuthTokenStore } from '../../../lib/auth-token-store';
import { ConfigManager } from '../../../lib/config-manager';
import { OutputFormatter } from '../../../lib/output-formatter';
import { ParamsStore } from '../../../lib/cli-params/params-store';
import { registerLogoutCommand } from '../logout-command';

describe('Logout Command', () => {
  let program: Command;

  beforeEach(() => {
    program = new Command();
    registerLogoutCommand(program);
    jest.clearAllMocks();
  });

  it('should register logout command', () => {
    const logoutCmd = program.commands.find((c) => c.name() === 'logout');
    expect(logoutCmd).toBeDefined();
  });

  it('should clear registry_auth_token from .thonnasrc', async () => {
    const logoutCmd = program.commands.find((c) => c.name() === 'logout');
    await logoutCmd!.parseAsync([], { from: 'user' });

    expect(AuthTokenStore.clearToken).toHaveBeenCalledTimes(1);
  });

  it('should remove legacy registry_auth_token from preferences', async () => {
    const logoutCmd = program.commands.find((c) => c.name() === 'logout');
    await logoutCmd!.parseAsync([], { from: 'user' });

    expect(ConfigManager.removeLegacyRegistryAuthToken).toHaveBeenCalledTimes(1);
  });

  it('should remove the params delivered at login (FEAT-005 AC-9.6)', async () => {
    const logoutCmd = program.commands.find((c) => c.name() === 'logout');
    await logoutCmd!.parseAsync([], { from: 'user' });

    expect(ParamsStore.clear).toHaveBeenCalledTimes(1);
  });

  it('should display confirmation message', async () => {
    const logoutCmd = program.commands.find((c) => c.name() === 'logout');
    await logoutCmd!.parseAsync([], { from: 'user' });

    expect(OutputFormatter.success).toHaveBeenCalledWith('Logged out successfully');
  });
});

