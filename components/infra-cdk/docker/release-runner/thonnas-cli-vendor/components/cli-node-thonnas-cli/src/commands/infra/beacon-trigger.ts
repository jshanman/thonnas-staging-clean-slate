/**
 * `thonnas infra beacon-trigger --env production` (FEAT-010 phase 3, AC-10.1): runs the production deployment beacon once through the infra
 * provider's `beaconTrigger` command, for support and local checks. Unlike the post-release beacon update it exits non-zero when the provider
 * fails, because a person asked for it. The provider itself refuses a non-production environment.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { Logger } from '../../lib/logger';
import { canonicalEnvName } from '../../lib/canonical-env';
import { GlobalOptions } from '../../lib/types';
import { InfraCommandBase } from './base';
import { pickBeaconProvider } from './beacon-hooks';

export interface InfraBeaconTriggerOptions extends GlobalOptions {
  env: string;
  component?: string;
}

// @intent Trigger the one beacon of a production environment once
export class InfraBeaconTriggerCommand extends InfraCommandBase {
  private readonly commandOptions: InfraBeaconTriggerOptions;

  private readonly transactionId = `infra-beacon-trigger-${Date.now()}`;

  constructor(options: InfraBeaconTriggerOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:beacon-trigger';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    const env = this.commandOptions.env;
    if (!env) {
      throw new Error('Missing required --env option');
    }
    const projectRoot = this.commandOptions.projectRoot ?? this.findRepoRoot(process.cwd());
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      requiresGitRepo: true,
      checkNodeVersion: true,
    });
    const providers = await this.discoverInfraProviders(projectRoot, this.commandOptions.component);
    const { status, provider } = pickBeaconProvider(providers);
    if (status !== 'capable' || !provider) {
      throw new Error(
        'No infra provider declares the deployment beacon (thonnas.infra_provider beaconProvision, beaconTrigger, beaconDeprovision). Install or upgrade an infra package that implements infra.thonnas-beacon.',
      );
    }
    await this.runProviderScript(provider, 'beaconTrigger', this.buildProviderArgs({ env: canonicalEnvName(env), projectRoot }), undefined, {
      projectRoot,
      configEnv: env,
    });
    Logger.success(`Deployment beacon triggered for env "${canonicalEnvName(env)}".`);
  }
}

