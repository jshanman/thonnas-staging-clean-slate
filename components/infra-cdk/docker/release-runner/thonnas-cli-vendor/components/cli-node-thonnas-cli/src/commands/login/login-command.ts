/**
 * `thonnas login` command — authenticate with the marketplace registry.
 *
 * Prompts for username/password, sends POST /auth/login to the resolved
 * registry URL, and stores the returned JWT in .thonnas/.thonnasrc.
 */

import { Command } from 'commander';
import { ConfigManager } from '../../lib/config-manager';
import { AuthTokenStore } from '../../lib/auth-token-store';
import { PackageSourceConfigManager } from '../../lib/package-source-config';
import { OutputFormatter } from '../../lib/output-formatter';
import { Logger } from '../../lib/logger';

// @intent Register login command for marketplace authentication
export function registerLoginCommand(parent: Command): void {
  parent
    .command('login')
    .description('Authenticate with the Thonnas marketplace registry')
    .action(async () => {
      try {
        await executeLogin();
      } catch (error: any) {
        OutputFormatter.error('Login failed', error);
        process.exit(1);
      }
    });
}

// @intent Execute interactive login flow against marketplace
async function executeLogin(): Promise<void> {
  // Dynamically import inquirer (ESM module)
  const inquirer = await import('inquirer');

  // Prompt for credentials (AC-AUTH-1.1)
  const answers = await inquirer.default.prompt([
    {
      type: 'input',
      name: 'username',
      message: 'Username:',
      validate: (input: string) => input.trim().length > 0 || 'Username is required',
    },
    {
      type: 'password',
      name: 'password',
      message: 'Password:',
      mask: '*',
      validate: (input: string) => input.trim().length > 0 || 'Password is required',
    },
  ]);

  const { username, password } = answers;

  // Resolve registry URL from preferences or .env (AC-AUTH-3.3)
  const registryUrl =
    (await ConfigManager.getPreference('registry_url')) ||
    PackageSourceConfigManager.getInstance().getRegistryUrl();
  const loginUrl = `${registryUrl}/api/v1/auth/login`;

  Logger.debug(`Authenticating against: ${loginUrl}`);

  // Send POST /auth/login (AC-AUTH-1.2)
  let response: Response;
  try {
    response = await fetch(loginUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  } catch (error: any) {
    // Marketplace unreachable (AC-AUTH-1.6)
    throw new Error(
      `Could not connect to marketplace at ${registryUrl}. ` +
      `Is the marketplace running? Error: ${error.message}`
    );
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Authentication failed (HTTP ${response.status}): ${body}`);
  }

  const data = await response.json() as { access_token: string };

  if (!data.access_token) {
    throw new Error('Invalid response from marketplace: missing access_token');
  }

  // Store JWT in .thonnas/.thonnasrc (AC-AUTH-1.4)
  await AuthTokenStore.setToken(data.access_token);

  // Success message (AC-AUTH-1.5)
  OutputFormatter.success(`Logged in as ${username}`);
}

