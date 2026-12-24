import { InfraCommandBase } from './base';
import { InfraApplyOptions } from './apply';
import { Logger } from '../../lib/logger';
import { isProductionEnv } from '../../lib/project-link/production-env';
import { BeaconHooks } from './beacon-hooks';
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
      yes: this.commandOptions.yes,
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
      await this.runProviderScript(provider, 'destroy', providerArgs, cliDeployContext, {
        projectRoot,
        configEnv: env,
      });
    }

    // @intent FEAT-010 phase 3: the production beacon goes with a FULL production destroy only. A partial destroy (one component, some strategies,
    // some targets) leaves the environment alive, so its beacon must keep renewing the lease.
    const partial =
      Boolean(this.commandOptions.component) || Boolean(this.commandOptions.strategies?.length) || Boolean(this.commandOptions.targetComponents?.length);
    if (isProductionEnv(env) && !partial) {
      await new BeaconHooks(this.commandOptions).deprovision(projectRoot, env);
    }

    Logger.success(`Infrastructure destroyed for env "${env}" using ${providers.length} provider(s).`);
  }
}


