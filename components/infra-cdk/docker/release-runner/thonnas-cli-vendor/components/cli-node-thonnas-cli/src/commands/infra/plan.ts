import { InfraCommandBase } from './base';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import {
  takePendingInfraProviderPrefixedArgs,
  validateInfraProviderPrefixedArgs,
  buildForwardedArgsForProviderRoute,
} from '../../lib/infra-provider-prefixed-args';

export interface InfraPlanOptions extends GlobalOptions {
  env: string;
  imageTag?: string;
  gitTag?: string;
  /** URL-safe deploy namespace for provider templates (hosts, buckets, etc.) */
  deploySlug?: string;
  component?: string;
  /** Restrict plan/apply/destroy to these strategy keys. */
  strategies?: string[];
  /** Restrict the aggregator to these app component keys (not the provider key). */
  targetComponents?: string[];
}

// @intent Provide CLI command to run infra planning pipeline
export class InfraPlanCommand extends InfraCommandBase {
  private readonly commandOptions: InfraPlanOptions;

  private readonly transactionId = `infra-plan-${Date.now()}`;

  constructor(options: InfraPlanOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:plan';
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
    const prefixed = takePendingInfraProviderPrefixedArgs();
    validateInfraProviderPrefixedArgs(
      prefixed,
      providers.map((p) => ({ componentKey: p.componentKey, routeKey: p.routeKey })),
    );
    // @intent Fall back to THONNAS_DEPLOY_SLUG so a pipeline that exports it reaches plan, apply and destroy alike
    const deploySlug = this.resolveDeploySlug(this.commandOptions.deploySlug);
    const baseArgs = this.buildProviderArgs({
      env,
      projectRoot,
      imageTag: this.commandOptions.imageTag,
      gitTag: this.commandOptions.gitTag,
      deploySlug,
      strategies: this.commandOptions.strategies,
      targetComponents: this.commandOptions.targetComponents,
      includeDryRun: true,
      dryRun: Boolean(this.commandOptions.dryRun),
    });

    const cliDeployContext = {
      gitTag: this.commandOptions.gitTag,
      deploySlug,
    };
    for (const provider of providers) {
      const providerArgs = [
        ...baseArgs,
        ...buildForwardedArgsForProviderRoute(prefixed, provider.routeKey),
      ];
      await this.runProviderScript(provider, 'plan', providerArgs, cliDeployContext, {
        projectRoot,
        configEnv: env,
      });
    }

    if (OutputFormatter.isJsonMode()) {
      OutputFormatter.success('Infra plan executed via providers', {
        env,
        providers: providers.map((provider) => provider.componentKey),
      });
      return;
    }

    Logger.success(`Infrastructure plan completed for env "${env}" using ${providers.length} provider(s).`);
  }

}


