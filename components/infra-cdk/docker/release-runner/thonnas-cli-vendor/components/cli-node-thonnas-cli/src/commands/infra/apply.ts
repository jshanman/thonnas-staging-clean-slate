import { InfraCommandBase } from './base';
import { InfraPlanOptions } from './plan';
import { Logger } from '../../lib/logger';
import { DeployGate } from '../../lib/project-link/deploy-gate';
import { monetizationGatesForCommand } from '../../lib/monetization-gates';
import { isProductionEnv } from '../../lib/project-link/production-env';
import { DeployHeartbeat } from '../../lib/project-link/deploy-heartbeat';
import { replayDeploymentOutbox } from '../../lib/project-link/deployment-replay';
import { BeaconProvisioner } from '../../lib/project-link/beacon-provisioner';
import { BeaconHooks } from './beacon-hooks';
import {
  takePendingInfraProviderPrefixedArgs,
  validateInfraProviderPrefixedArgs,
  buildForwardedArgsForProviderRoute,
} from '../../lib/infra-provider-prefixed-args';

export interface InfraApplyOptions extends InfraPlanOptions {}

// @intent Deploy CDK stacks for resolved infra plans
export class InfraApplyCommand extends InfraCommandBase {
  private readonly commandOptions: InfraApplyOptions;

  private readonly transactionId = `infra-apply-${Date.now()}`;

  constructor(options: InfraApplyOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:apply';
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
    // Only a production apply that is not a dry run reads the gates: those are the exempt cases of the gate itself
    // @intent Keep the stored gates fresh before a production apply
    const gates = monetizationGatesForCommand();
    if (!this.commandOptions.dryRun && isProductionEnv(env)) await gates?.ensureFresh();
    // @intent Phase 4b: a production apply first asks the marketplace when the project has paid-on-deploy packages (a dry run is exempt)
    await new DeployGate({
      env,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
      onFeatureRefused: () => gates?.refreshOnce() ?? Promise.resolve(),
    }).authorize();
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
      await this.runProviderScript(provider, 'apply', providerArgs, cliDeployContext, {
        projectRoot,
        configEnv: env,
      });
    }

    Logger.success(`Infrastructure deployed for env "${env}" using ${providers.length} provider(s).`);
    // @intent FEAT-010 phase 3: a full production apply also creates or updates the deployment beacon (a release later tells it which deployment is live)
    const beaconHooks = new BeaconHooks(this.commandOptions);
    let beaconProvider: Awaited<ReturnType<BeaconHooks['resolve']>> | undefined;
    await new BeaconProvisioner({
      env,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      partial: Boolean(this.commandOptions.component) || Boolean(this.commandOptions.strategies?.length) || Boolean(this.commandOptions.targetComponents?.length),
      root: projectRoot,
      resolveProvider: async () => {
        beaconProvider = await beaconHooks.resolve(projectRoot);
        return beaconProvider.status;
      },
      runProvision: async (args, extraEnv) => {
        if (!beaconProvider?.provider) throw new Error('no beacon provider');
        await beaconHooks.run(beaconProvider.provider, 'beaconProvision', args, projectRoot, env, extraEnv);
      },
    }).provision();
    // @intent Phase 5b: report what the project holds after the apply succeeded (a failed provider threw above); a failure here only warns
    await new DeployHeartbeat({
      env,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
    }).send();
    // @intent FEAT-010 phase 2 (AC-4.3): earlier deployments that could not be sent go out now; silent, bounded, never throws
    await replayDeploymentOutbox(projectRoot, { silent: !!(this.commandOptions.json || this.commandOptions.quiet) });
  }
}


