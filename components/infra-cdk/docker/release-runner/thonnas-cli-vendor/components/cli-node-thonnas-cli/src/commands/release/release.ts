import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { CommandBase } from '../../lib/command-base';
import { InfraCommandBase } from '../infra/base';
import { assertEnvNotNamedRelease, canonicalEnvName } from '../../lib/canonical-env';
import { DeployGate } from '../../lib/project-link/deploy-gate';
import { monetizationGatesForCommand } from '../../lib/monetization-gates';
import { isProductionEnv } from '../../lib/project-link/production-env';
import { Deadline, attemptTimeoutMs } from '../../lib/project-link/deadline';
import { DeployHeartbeat } from '../../lib/project-link/deploy-heartbeat';
import { DeploymentReporter } from '../../lib/project-link/deployment-reporter';
import { BeaconTrigger } from '../../lib/project-link/beacon-trigger';
import { BeaconHooks } from '../infra/beacon-hooks';
import { parseReleaseTargets, type ReleaseTarget } from './target';
import { findTargetDirectory, resolveRuntimeStrategyKey } from './resolve-strategy';
import { resolveDeploySlug } from '../../lib/validate-deploy-slug';

// @intent Name the slug in operator messages only when there is one
export function deploySlugLabel(deploySlug?: string): string {
  return deploySlug ? ` deploy slug "${deploySlug}"` : '';
}

export interface ReleaseCommandOptions extends GlobalOptions {
  env: string;
  /** Infra provider key (same as `thonnas infra --component`). */
  component?: string;
  /** App package keys (comma list). */
  targetComponent?: string | string[];
  lib?: string;
  module?: string;
  imageTag?: string;
  hook?: 'release' | 'rollback';
  releaseId?: string;
  /** Print the resolved, dependency-ordered release plan without running anything. */
  dryRun?: boolean;
  /** `--deploy-slug [slug]` as Commander gives it: a slug, or `true` for a bare flag (use THONNAS_DEPLOY_SLUG). */
  deploySlug?: string | boolean;
}

// @intent Fail closed when rollback omits --release-id
export function assertRollbackReleaseId(releaseId?: string): string {
  const id = releaseId?.trim();
  if (!id) {
    throw new Error('Missing required --release-id. List ids with `thonnas release history --env`.');
  }
  return id;
}

// @intent Pick the provider that implements the strategy and exposes the hook
export function selectReleaseProvider<
  T extends { commandPrefixes: { release?: string; rollback?: string; history?: string }; implementsStrategies: string[] },
>(providers: T[], strategyKey?: string, hook: 'release' | 'rollback' | 'history' = 'release'): T {
  const capable = providers.filter((p) => p.commandPrefixes[hook]);
  if (capable.length === 0) {
    throw new Error(
      `No infra provider exposes thonnas.infra_provider.${hook}. Install/upgrade an infra package that implements the resolved strategy.`,
    );
  }
  const match = strategyKey
    ? capable.find((p) => p.implementsStrategies.includes(strategyKey))
    : capable[0];
  if (!match) {
    throw new Error(
      `No installed provider implements "${strategyKey}" with infra_provider.${hook}.`,
    );
  }
  return match;
}

export class ReleaseDispatch extends InfraCommandBase {
  constructor(options: GlobalOptions) {
    super(options);
  }

  getCommandName(): string {
    return 'release';
  }

  getTransactionId(): string {
    return `release-${Date.now()}`;
  }

  async execute(): Promise<void> {
    /* dispatch uses runProviderRelease */
  }

  async runProviderRelease(
    projectRoot: string,
    env: string,
    target: ReleaseTarget | undefined,
    strategyKey: string | undefined,
    imageTag?: string,
    providerComponent?: string,
    hook: 'release' | 'rollback' = 'release',
    releaseId?: string,
    dryRun?: boolean,
    deploySlug?: string,
  ): Promise<void> {
    const providers = await this.discoverInfraProviders(projectRoot, providerComponent);
    // @intent Forward optional package filters; omit them for the provider's full aggregator
    const invoke = async (match: (typeof providers)[number], nextTarget?: ReleaseTarget, nextStrategy?: string) => {
      const args = this.buildProviderArgs({
        env,
        projectRoot,
        imageTag,
        deploySlug,
        includeDryRun: true,
        dryRun,
      });
      if (nextTarget?.kind === 'component') {
        args.push('--target-component', nextTarget.key);
      } else if (nextTarget) {
        args.push(`--${nextTarget.kind}`, nextTarget.key);
      }
      if (nextStrategy) {
        args.push('--strategy', nextStrategy);
      }
      if (hook === 'rollback') {
        args.push('--release-id', assertRollbackReleaseId(releaseId));
      }
      // @intent Same two channels as thonnas infra: the --deploy-slug argument and THONNAS_DEPLOY_SLUG in the provider's environment
      await this.runProviderScript(match, hook, args, deploySlug ? { deploySlug } : undefined, {
        projectRoot,
        configEnv: env,
      });
    };
    if (target) {
      const match = selectReleaseProvider(providers, strategyKey, hook);
      await invoke(match, target, strategyKey);
      return;
    }
    const capable = providers.filter((p) => p.commandPrefixes[hook]);
    if (capable.length === 0) {
      throw new Error(
        `No infra provider exposes thonnas.infra_provider.${hook}. Install/upgrade an infra package that implements the resolved strategy.`,
      );
    }
    for (const match of capable) {
      await invoke(match);
    }
  }
}

// @intent Dispatch artifact rollout to the provider that implements the resolved strategy
export class ReleaseCommand extends CommandBase {
  private readonly commandOptions: ReleaseCommandOptions;
  private readonly transactionId = `release-${Date.now()}`;

  constructor(options: ReleaseCommandOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'release';
  }

  getTransactionId(): string {
    return this.transactionId;
  }

  async execute(): Promise<void> {
    const env = this.commandOptions.env;
    if (!env) {
      throw new Error('Missing required --env option');
    }
    assertEnvNotNamedRelease(env);
    const targets = parseReleaseTargets(this.commandOptions);
    const projectRoot = this.commandOptions.projectRoot ?? this.findRepoRoot(process.cwd());
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      requiresGitRepo: true,
      checkNodeVersion: true,
    });
    const hook = this.commandOptions.hook ?? 'release';
    // @intent Resolve the slug once, before any gate or provider runs: an invalid slug must stop the release, never fall back to the unslugged env
    const deploySlug = resolveDeploySlug(this.commandOptions.deploySlug);
    const releaseId = hook === 'rollback' ? assertRollbackReleaseId(this.commandOptions.releaseId) : undefined;
    // Only a production release that is not a rollback or a dry run reads the gates: those are the exempt cases of the gate itself, and a rollback must never wait
    // @intent Keep the stored gates fresh before a production release
    const gates = monetizationGatesForCommand();
    if (hook !== 'rollback' && !this.commandOptions.dryRun && isProductionEnv(env)) await gates?.ensureFresh();
    // @intent Phase 4b: a production release first asks the marketplace when the project has paid-on-deploy packages (rollback and dry run are exempt)
    await new DeployGate({
      env,
      hook,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
      onFeatureRefused: () => gates?.refreshOnce() ?? Promise.resolve(),
    }).authorize();
    const dispatch = new ReleaseDispatch(this.commandOptions);
    if (targets.length === 0) {
      await dispatch.runProviderRelease(
        projectRoot,
        canonicalEnvName(env),
        undefined,
        undefined,
        this.commandOptions.imageTag,
        this.commandOptions.component,
        hook,
        releaseId,
        this.commandOptions.dryRun,
        deploySlug,
      );
      if (!this.commandOptions.dryRun) {
        Logger.success(
          `${hook === 'rollback' ? 'Rollback' : 'Release'} dispatched for ${this.commandOptions.component ? `provider "${this.commandOptions.component}"` : 'all release providers'} env "${canonicalEnvName(env)}"${deploySlugLabel(deploySlug)} (full aggregator).`,
        );
      }
    } else {
      await this.releaseTargets(dispatch, targets, projectRoot, env, hook, releaseId, deploySlug);
    }
    // @intent Phase 5b: report what the project holds after the release succeeded (a failed release threw above); a failure here only warns.
    // FEAT-010 phase 2: the heartbeat (subscription diff) and the deployment report share one time budget, so a dead marketplace adds at most
    // that much time to a release (AC-4.1) and never changes its exit code (AC-4.2).
    const deadline = new Deadline();
    await new DeployHeartbeat({
      env,
      hook,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
      timeoutMs: Math.max(1, Math.min(attemptTimeoutMs(), deadline.remaining())),
    }).send();
    const report = await new DeploymentReporter({
      env,
      hook,
      releaseId: this.commandOptions.releaseId,
      imageTag: this.commandOptions.imageTag,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
      deadline,
    }).report();
    // @intent FEAT-010 phase 3: after the deployment is recorded, tell the production beacon (created by `thonnas infra apply`) which deployment is
    // live and run it once. It runs after the time-budgeted block above because the provider may take a while; it never changes the exit code of a
    // release that already succeeded.
    const beaconHooks = new BeaconHooks(this.commandOptions);
    let beaconProvider: Awaited<ReturnType<BeaconHooks['resolve']>> | undefined;
    await new BeaconTrigger({
      env,
      hook,
      dryRun: this.commandOptions.dryRun,
      json: this.commandOptions.json,
      quiet: this.commandOptions.quiet,
      root: projectRoot,
      report,
      resolveProvider: async () => {
        beaconProvider = await beaconHooks.resolve(projectRoot);
        return beaconProvider.status;
      },
      runTrigger: async (args, extraEnv) => {
        if (!beaconProvider?.provider) throw new Error('no beacon provider');
        await beaconHooks.run(beaconProvider.provider, 'beaconTrigger', args, projectRoot, env, extraEnv);
      },
    }).trigger();
  }

  private async releaseTargets(
    dispatch: ReleaseDispatch,
    targets: ReleaseTarget[],
    projectRoot: string,
    env: string,
    hook: 'release' | 'rollback',
    releaseId: string | undefined,
    deploySlug: string | undefined,
  ): Promise<void> {
    for (const target of targets) {
      const packageDir = findTargetDirectory(projectRoot, target);
      const strategyKey = resolveRuntimeStrategyKey(packageDir, canonicalEnvName(env));
      await dispatch.runProviderRelease(
        projectRoot,
        canonicalEnvName(env),
        target,
        strategyKey,
        this.commandOptions.imageTag,
        this.commandOptions.component,
        hook,
        releaseId,
        this.commandOptions.dryRun,
        deploySlug,
      );
      if (!this.commandOptions.dryRun) {
        Logger.success(
          `${hook === 'rollback' ? 'Rollback' : 'Release'} dispatched for ${target.kind} "${target.key}" env "${canonicalEnvName(env)}"${deploySlugLabel(deploySlug)}${strategyKey ? ` (${strategyKey})` : ''}.`,
        );
      }
    }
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
        throw new Error('Unable to locate repository root (missing "components" directory)');
      }
      current = parent;
    }
  }
}

