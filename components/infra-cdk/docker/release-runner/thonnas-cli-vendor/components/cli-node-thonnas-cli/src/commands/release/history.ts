import { GlobalOptions } from '../../lib/types';
import { CommandBase } from '../../lib/command-base';
import { InfraCommandBase } from '../infra/base';
import { Logger } from '../../lib/logger';
import { assertEnvNotNamedRelease, canonicalEnvName } from '../../lib/canonical-env';
import { resolveDeploySlug } from '../../lib/validate-deploy-slug';

export interface HistoryCommandOptions extends GlobalOptions {
  env: string;
  component?: string;
  /** `--deploy-slug [slug]` as Commander gives it: a slug, or `true` for a bare flag (use THONNAS_DEPLOY_SLUG). */
  deploySlug?: string | boolean;
}

// @intent Build provider history argv; --env is required
export function buildHistoryProviderArgs(env: string, projectRoot?: string, deploySlug?: string): string[] {
  const args = ['--env', canonicalEnvName(env)];
  if (projectRoot) {
    args.push('--project-root', projectRoot);
  }
  // @intent Receipts are kept per deploy slug; without one the provider lists the unslugged env's receipts
  if (deploySlug) {
    args.push('--deploy-slug', deploySlug);
  }
  return args;
}

export class HistoryDispatch extends InfraCommandBase {
  constructor(options: GlobalOptions) {
    super(options);
  }

  getCommandName(): string {
    return 'history';
  }

  getTransactionId(): string {
    return `history-${Date.now()}`;
  }

  async execute(): Promise<void> {
    /* dispatch uses runProviderHistory */
  }

  async runProviderHistory(
    projectRoot: string,
    env: string,
    providerComponent?: string,
    deploySlug?: string,
  ): Promise<void> {
    const providers = await this.discoverInfraProviders(projectRoot, providerComponent);
    const capable = providers.filter((provider) => provider.commandPrefixes.history);
    if (capable.length === 0) {
      throw new Error(
        'No infra provider exposes thonnas.infra_provider.history. Install/upgrade an infra package that persists release receipts.',
      );
    }
    const args = buildHistoryProviderArgs(env, projectRoot, deploySlug);
    for (const match of capable) {
      await this.runProviderScript(match, 'history', args, deploySlug ? { deploySlug } : undefined, {
        projectRoot,
        configEnv: env,
      });
    }
  }
}

// @intent List SSM release receipts via the provider history hook
export class HistoryCommand extends CommandBase {
  private readonly commandOptions: HistoryCommandOptions;

  constructor(options: HistoryCommandOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'history';
  }

  getTransactionId(): string {
    return `history-${Date.now()}`;
  }

  async execute(): Promise<void> {
    const env = this.commandOptions.env;
    if (!env) {
      throw new Error('Missing required --env option');
    }
    assertEnvNotNamedRelease(env);
    const deploySlug = resolveDeploySlug(this.commandOptions.deploySlug);
    const projectRoot = this.commandOptions.projectRoot ?? this.findRepoRoot(process.cwd());
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      requiresGitRepo: true,
      checkNodeVersion: true,
    });
    const dispatch = new HistoryDispatch(this.commandOptions);
    await dispatch.runProviderHistory(projectRoot, canonicalEnvName(env), this.commandOptions.component, deploySlug);
    Logger.success(
      `Release history dispatched for ${this.commandOptions.component ? `provider "${this.commandOptions.component}"` : 'all history providers'} env "${canonicalEnvName(env)}"${deploySlug ? ` deploy slug "${deploySlug}"` : ''}.`,
    );
  }

  private findRepoRoot(startDir: string): string {
    const { existsSync } = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    let current = path.resolve(startDir);
    while (true) {
      if (existsSync(path.join(current, 'components'))) {
        return current;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return path.resolve(startDir);
      }
      current = parent;
    }
  }
}

