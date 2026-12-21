import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import { CommandBase } from '../../lib/command-base';
import { InfraCommandBase } from '../infra/base';
import { assertEnvNotNamedRelease, canonicalEnvName } from '../../lib/canonical-env';
import { parseReleaseTargets, type ReleaseTarget } from './target';
import { findTargetDirectory, resolveRuntimeStrategyKey } from './resolve-strategy';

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

class ReleaseDispatch extends InfraCommandBase {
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
  ): Promise<void> {
    const providers = await this.discoverInfraProviders(projectRoot, providerComponent);
    // @intent Forward optional package filters; omit them for the provider's full aggregator
    const invoke = async (match: (typeof providers)[number], nextTarget?: ReleaseTarget, nextStrategy?: string) => {
      const args = this.buildProviderArgs({
        env,
        projectRoot,
        imageTag,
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
      await this.runProviderScript(match, hook, args, undefined, {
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
    const releaseId = hook === 'rollback' ? assertRollbackReleaseId(this.commandOptions.releaseId) : undefined;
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
      );
      if (!this.commandOptions.dryRun) {
        Logger.success(
          `${hook === 'rollback' ? 'Rollback' : 'Release'} dispatched for ${this.commandOptions.component ? `provider "${this.commandOptions.component}"` : 'all release providers'} env "${canonicalEnvName(env)}" (full aggregator).`,
        );
      }
      return;
    }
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
      );
      if (!this.commandOptions.dryRun) {
        Logger.success(
          `${hook === 'rollback' ? 'Rollback' : 'Release'} dispatched for ${target.kind} "${target.key}" env "${canonicalEnvName(env)}"${strategyKey ? ` (${strategyKey})` : ''}.`,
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

