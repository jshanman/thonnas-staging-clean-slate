/**
 * `thonnas login` command — authenticate with the marketplace registry.
 *
 * Prompts for username/password, sends POST /auth/login to the resolved
 * registry URL, and stores the returned JWT in .thonnas/.thonnasrc.
 *
 * With --web the browser signs in instead: the marketplace's /cli-auth page
 * hands the web session to a loopback listener of this process (lib/web-login).
 */

import { Command } from 'commander';
import { AuthTokenStore } from '../../lib/auth-token-store';
import { resolveRegistryUrlForPublish } from '../../lib/package-source-config';
import { OutputFormatter } from '../../lib/output-formatter';
import { Logger } from '../../lib/logger';
import { ParamsStore } from '../../lib/cli-params/params-store';
import { GATES_SECTION, parseDecisions, toStoredDecisions } from '../../lib/monetization-gates/decisions';
import { DEFAULT_WEB_LOGIN_TIMEOUT_MS, runWebLogin } from '../../lib/web-login/web-login';
import { openBrowser } from '../../lib/web-login/open-browser';
import { keepMethodOnRedirect } from '../../lib/keep-method-on-redirect';

// @intent Register login command for marketplace authentication
export function registerLoginCommand(parent: Command): void {
  parent
    .command('login')
    .description('Authenticate with the Thonnas marketplace registry')
    .option('--web', 'Sign in through your browser session on the marketplace instead of typing a password')
    .option('--timeout <seconds>', 'With --web: how long to wait for the browser sign-in', String(DEFAULT_WEB_LOGIN_TIMEOUT_MS / 1000))
    .action(async (options: { web?: boolean; timeout?: string }) => {
      try {
        if (options.web) await executeWebLogin(options.timeout);
        else await executeLogin();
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

  // Resolve registry URL like publish and project link: env var, then .env.{env} (config resolve), then project/preferences, then the default (AC-AUTH-3.3).
  // The environment must win over preferences so a project can point its CLI at a local marketplace without touching the committed preferences.
  const registryUrl = resolveRegistryUrlForPublish({});
  const loginUrl = `${registryUrl}/api/v1/auth/login`;

  Logger.debug(`Authenticating against: ${loginUrl}`);

  // Send POST /auth/login (AC-AUTH-1.2)
  let response: Response;
  try {
    // @intent An http:// marketplace address redirects to https; keep the POST and its body across that redirect
    response = await keepMethodOnRedirect(fetch)(loginUrl, {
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

  const data = await response.json() as { access_token: string; decisions?: unknown };

  if (!data.access_token) {
    throw new Error('Invalid response from marketplace: missing access_token');
  }

  // Store JWT in .thonnas/.thonnasrc (AC-AUTH-1.4)
  await AuthTokenStore.setToken(data.access_token);

  await storeDeliveredParams(registryUrl, data.decisions);

  // Success message (AC-AUTH-1.5)
  OutputFormatter.success(`Logged in as ${username}`);
}

// @intent Sign in through the browser; ends exactly like the password login (same token file, same params, same message)
async function executeWebLogin(timeoutOption?: string): Promise<void> {
  const seconds = Number(timeoutOption);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`--timeout must be a positive number of seconds, got: ${timeoutOption}`);
  }

  const registryUrl = resolveRegistryUrlForPublish({});
  Logger.debug(`Web login against: ${registryUrl}`);

  const result = await runWebLogin({
    registryUrl,
    openBrowser,
    timeoutMs: seconds * 1000,
    // @intent Written to stderr: the link must show under --quiet and must not break a --json stdout
    onAuthorizeUrl: (url, opened) => {
      const lead = opened ? 'Your browser was opened to sign in. If it did not open, visit:' : 'Could not open a browser. To sign in, visit:';
      process.stderr.write(`${lead}\n  ${url}\nWaiting for the sign-in to finish...\n`);
    },
  });

  await AuthTokenStore.setToken(result.accessToken);

  await storeDeliveredParams(registryUrl, result.decisions);

  OutputFormatter.success(result.email ? `Logged in as ${result.email}` : 'Logged in');
}

// A section is bound to the account that logged in: this login replaces it, or removes the previous account's when none is delivered
// @intent Keep the params delivered at login; never fail the login
async function storeDeliveredParams(registryUrl: string, decisions: unknown): Promise<void> {
  try {
    const parsed = parseDecisions(decisions);
    if (parsed) await ParamsStore.writeSection(GATES_SECTION, registryUrl, toStoredDecisions(parsed));
    else await ParamsStore.removeSection(GATES_SECTION, registryUrl);
  } catch (error: unknown) {
    Logger.debug(`Could not store the params delivered at login: ${(error as Error).message}`);
  }
}

