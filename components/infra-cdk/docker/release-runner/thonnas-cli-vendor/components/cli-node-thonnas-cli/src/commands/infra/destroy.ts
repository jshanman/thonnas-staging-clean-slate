import { InfraCommandBase } from './base';
import { InfraApplyOptions } from './apply';
import { Logger } from '../../lib/logger';
import {
  takePendingInfraProviderPrefixedArgs,
  validateInfraProviderPrefixedArgs,
  buildForwardedArgsForProviderRoute,
} from '../../lib/infra-provider-prefixed-args';

// @intent Tear down CDK stacks for a given environment
export class InfraDestroyCommand extends InfraCommandBase {
  private readonly commandOptions: InfraApplyOptions;

  private readonly transactionId = `infra-destroy-${Date.now()}`;

  constructor(options: InfraApplyOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:destroy';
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
    const baseArgs = this.buildProviderArgs({
      env,
      projectRoot,
      imageTag: this.commandOptions.imageTag,
      gitTag: this.commandOptions.gitTag,
      deploySlug: this.commandOptions.deploySlug,
      strategies: this.commandOptions.strategies,
      targetComponents: this.commandOptions.targetComponents,
      yes: this.commandOptions.yes,
    });

    const cliDeployContext = {
      gitTag: this.commandOptions.gitTag,
      deploySlug: this.commandOptions.deploySlug,
    };
    for (const provider of providers) {
      const providerArgs = [
        ...baseArgs,
        ...buildForwardedArgsForProviderRoute(prefixed, provider.routeKey),
      ];
      await this.runProviderScript(provider, 'destroy', providerArgs, cliDeployContext, {
        projectRoot,
        configEnv: env,
      });
    }

    Logger.success(`Infrastructure destroyed for env "${env}" using ${providers.length} provider(s).`);
  }
}


