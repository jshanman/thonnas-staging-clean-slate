/**
 * `thonnas logout` command — clear stored authentication token.
 */

import { Command } from 'commander';
import { ConfigManager } from '../../lib/config-manager';
import { AuthTokenStore } from '../../lib/auth-token-store';
import { OutputFormatter } from '../../lib/output-formatter';
import { ParamsStore } from '../../lib/cli-params/params-store';

// @intent Register logout command to clear marketplace auth token
export function registerLogoutCommand(parent: Command): void {
  parent
    .command('logout')
    .description('Clear stored marketplace authentication token')
    .action(async () => {
      try {
        // Clear registry_auth_token from .thonnas/.thonnasrc (AC-AUTH-2.1)
        await AuthTokenStore.clearToken();
        await ConfigManager.removeLegacyRegistryAuthToken();
        // @intent Params delivered at login belong to the signed-in account (FEAT-005 AC-9.6)
        await ParamsStore.clear();

        // Confirmation message (AC-AUTH-2.2)
        OutputFormatter.success('Logged out successfully');
      } catch (error: any) {
        OutputFormatter.error('Logout failed', error);
        process.exit(1);
      }
    });
}

