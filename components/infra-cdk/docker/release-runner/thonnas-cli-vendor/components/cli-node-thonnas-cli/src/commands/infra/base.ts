import fs from 'node:fs';
import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { GlobalOptions, ThonnasPackage } from '../../lib/types';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { PackageParser } from '../../lib/package-parser';
import { isDirectoryOrSymlinkToDirSync } from '../../lib/discovery';
import { assertValidDeploySlug, resolveDeploySlug } from '../../lib/validate-deploy-slug';
import { buildInfraProviderCommandLine } from '../../lib/infra-provider-shell';
import { mergeThonnasScriptChildEnv } from '../../lib/thonnas-script-env';
import type { InfraProviderScripts, ThonnasBeaconCapability } from '../../lib/types';
import { isInfraProviderStrategy } from '../../lib/is-infra-provider-strategy';
import { assertEnvNotNamedRelease } from '../../lib/canonical-env';

export type ProviderScript =
  | 'plan'
  | 'apply'
  | 'destroy'
  | 'identityAssume'
  | 'release'
  | 'rollback'
  | 'history'
  | 'beaconProvision'
  | 'beaconTrigger'
  | 'beaconDeprovision';

export const BEACON_SCRIPTS = ['beaconProvision', 'beaconTrigger', 'beaconDeprovision'] as const;

export interface InfraProviderInfo {
  componentKey: string;
  /** Prefix for CLI args: --<routeKey>:opt=value (from thonnas.infra_provider.key or component key) */
  routeKey: string;
  packageName: string;
  directory: string;
  /** Shell command prefix from thonnas-package (e.g. `npm run infra:plan --`); CLI appends forwarded argv */
  implementsStrategies: string[];
  commandPrefixes: Record<'plan' | 'apply' | 'destroy', string> & {
    identityAssume?: string;
    release?: string;
    rollback?: string;
    history?: string;
    beaconProvision?: string;
    beaconTrigger?: string;
    beaconDeprovision?: string;
  };
  /** FEAT-010: `thonnas.beacon` of the provider's package (`not-applicable`, or the handler module) */
  beacon?: ThonnasBeaconCapability;
}

// @intent Provide shared helpers for infra plan/apply/destroy commands
export abstract class InfraCommandBase extends CommandBase {
  protected constructor(options: GlobalOptions) {
    super(options);
  }

  protected findRepoRoot(startDir: string): string {
    let current = path.resolve(startDir);
    const marker = 'components';
    while (true) {
      if (fs.existsSync(path.join(current, marker))) {
        return current;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        throw new Error('Unable to locate repository root (missing "components" directory)');
      }
      current = parent;
    }
  }

  // @intent Discover two-segment infra.{tool} providers via shared matcher
  protected async discoverInfraProviders(repoRoot: string, componentFilter?: string): Promise<InfraProviderInfo[]> {
    const componentsDir = path.join(repoRoot, 'components');
    const entries = await fsPromises.readdir(componentsDir, { withFileTypes: true });
    const providers: InfraProviderInfo[] = [];

    for (const entry of entries) {
      const componentDir = path.join(componentsDir, entry.name);
      if (!isDirectoryOrSymlinkToDirSync(componentDir)) continue;
      const thonnasPath = path.join(componentDir, 'thonnas-package.json');
      if (!fs.existsSync(thonnasPath)) {
        continue;
      }

      let pkg: ThonnasPackage;
      try {
        pkg = PackageParser.parseThonnasPackageSync(thonnasPath);
      } catch (error) {
        Logger.warn(`[infra] Skipping ${entry.name}: ${(error as Error).message}`);
        continue;
      }

      const strategies = pkg.thonnas.implements_strategies ?? [];
      const hasInfraStrategy = strategies.some((strategy) => isInfraProviderStrategy(strategy));
      if (!hasInfraStrategy) {
        continue;
      }

      const componentKey = pkg.thonnas.key || entry.name;
      if (componentFilter && !this.matchesComponentFilter(componentFilter, componentKey, pkg.name, entry.name)) {
        continue;
      }

      const scripts = pkg.thonnas.infra_provider;
      if (!scripts) {
        Logger.warn(
          `[infra] Component ${componentKey} implements infra.* strategies but is missing thonnas.infra_provider`,
        );
        continue;
      }

      const routeKey = this.getInfraProviderRouteKey(scripts, componentKey);
      const commandPrefixes = this.normalizeInfraProviderCommands(scripts, componentKey);
      if (!commandPrefixes) {
        continue;
      }

      providers.push({
        componentKey,
        routeKey,
        packageName: pkg.name,
        directory: componentDir,
        implementsStrategies: strategies,
        commandPrefixes,
        ...(pkg.thonnas.beacon ? { beacon: pkg.thonnas.beacon } : {}),
      });
    }

    if (componentFilter && providers.length === 0) {
      throw new Error(
        `No infra provider matched "${componentFilter}". Ensure the component implements infra.* and exposes thonnas.infra_provider plan/apply/destroy commands.`,
      );
    }

    if (!providers.length) {
      throw new Error(
        'No infra providers found. Install a component that implements infra.* strategies and declares thonnas.infra_provider.',
      );
    }

    return providers;
  }

  /** @intent One slug rule for every provider command: the --deploy-slug flag wins, else THONNAS_DEPLOY_SLUG; empty means no slug */
  protected resolveDeploySlug(flagValue: unknown): string | undefined {
    return resolveDeploySlug(flagValue);
  }

  protected buildProviderArgs(options: {
    env: string;
    projectRoot?: string;
    imageTag?: string;
    gitTag?: string;
    deploySlug?: string;
    strategies?: string[];
    targetComponents?: string[];
    includeDryRun?: boolean;
    dryRun?: boolean;
    yes?: boolean;
  }): string[] {
    if (options.deploySlug) {
      assertValidDeploySlug(options.deploySlug);
    }
    assertEnvNotNamedRelease(options.env);
    const args = ['--env', options.env];
    if (options.projectRoot) {
      args.push('--project-root', options.projectRoot);
    }
    if (options.imageTag) {
      args.push('--image-tag', options.imageTag);
    }
    if (options.gitTag) {
      args.push('--git-tag', options.gitTag);
    }
    if (options.deploySlug) {
      args.push('--deploy-slug', options.deploySlug);
    }
    if (options.strategies?.length) {
      args.push('--strategies', options.strategies.join(','));
    }
    if (options.targetComponents?.length) {
      args.push('--target-component', options.targetComponents.join(','));
    }
    if (options.includeDryRun && options.dryRun) {
      args.push('--dry-run');
    }
    if (options.yes) {
      args.push('--yes');
    }
    return args;
  }

  /** @intent Resolve npm-style route key from manifest or fall back to component key */
  protected getInfraProviderRouteKey(scripts: InfraProviderScripts, componentKey: string): string {
    const k = scripts.key?.trim();
    return k && k.length > 0 ? k : componentKey;
  }

  /** @intent Pass CLI deploy context and standard Thonnas script env into provider children */
  protected async runProviderScript(
    provider: InfraProviderInfo,
    script: ProviderScript,
    args: string[],
    cliDeployContext: { gitTag?: string; deploySlug?: string } | undefined,
    thonnasScriptContext: { projectRoot: string; configEnv: string },
    /** Extra child environment (FEAT-010: the beacon secret travels here, never in argv); never logged */
    extraEnv?: Record<string, string>,
  ): Promise<void> {
    const commandPrefix = provider.commandPrefixes[script];
    if (!commandPrefix) {
      throw new Error(`Provider ${provider.componentKey} does not expose thonnas.infra_provider.${script}`);
    }
    const commandLine = buildInfraProviderCommandLine(commandPrefix, args);
    Logger.info(`[infra] ${provider.componentKey} → ${commandLine}`);

    const baseEnv = await mergeThonnasScriptChildEnv(thonnasScriptContext.projectRoot, {
      configEnv: thonnasScriptContext.configEnv,
      // @intent Cloud infra providers deploy shared infrastructure; they never use the local instance name
      instance: 'none',
    });

    await new Promise<void>((resolve, reject) => {
      const spawnOpts: Parameters<typeof spawn>[2] = {
        cwd: provider.directory,
        stdio: 'inherit',
        shell: true,
        env: {
          ...baseEnv,
          ...(extraEnv ?? {}),
          ...(cliDeployContext?.gitTag ? { THONNAS_GIT_TAG: cliDeployContext.gitTag } : {}),
          ...(cliDeployContext?.deploySlug ? { THONNAS_DEPLOY_SLUG: cliDeployContext.deploySlug } : {}),
        },
      };
      const child = spawn(commandLine, spawnOpts);

      child.on('error', (error) => reject(error));
      child.on('exit', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(`Provider ${provider.componentKey} command exited with code ${code}: ${commandLine}`),
          );
        }
      });
    });
  }

  private matchesComponentFilter(
    filter: string,
    componentKey: string,
    packageName: string,
    directoryName: string,
  ): boolean {
    const normalized = filter.toLowerCase();
    return (
      componentKey.toLowerCase() === normalized ||
      packageName.toLowerCase() === normalized ||
      directoryName.toLowerCase() === normalized
    );
  }

  private normalizeInfraProviderCommands(
    scripts: InfraProviderScripts,
    componentKey: string,
  ): Record<'plan' | 'apply' | 'destroy', string> & {
    identityAssume?: string;
    release?: string;
    rollback?: string;
    history?: string;
    beaconProvision?: string;
    beaconTrigger?: string;
    beaconDeprovision?: string;
  } | null {
    const missing = (['plan', 'apply', 'destroy'] as ProviderScript[]).find((scriptName) => !scripts[scriptName]);
    if (missing) {
      Logger.warn(
        `[infra] Component ${componentKey} missing thonnas.infra_provider.${missing} command`,
      );
      return null;
    }
    const plan = String(scripts.plan).trim();
    const apply = String(scripts.apply).trim();
    const destroy = String(scripts.destroy).trim();
    if (!plan || !apply || !destroy) {
      Logger.warn(`[infra] Component ${componentKey} has empty infra provider plan/apply/destroy command`);
      return null;
    }
    const identityAssume = scripts.identityAssume ? String(scripts.identityAssume).trim() : '';
    const release = scripts.release ? String(scripts.release).trim() : '';
    const rollback = scripts.rollback ? String(scripts.rollback).trim() : '';
    const history = scripts.history ? String(scripts.history).trim() : '';
    if (release && !rollback) {
      throw new Error(
        `Component ${componentKey} exposes thonnas.infra_provider.release without rollback. A release hook must be rollbackable.`,
      );
    }
    // @intent FEAT-010: the beacon commands are all-or-none. The missing-beacon warning for a release provider is NOT printed here (this runs for plan, apply and destroy too); the provisioner prints it once.
    const beaconProvision = scripts.beaconProvision ? String(scripts.beaconProvision).trim() : '';
    const beaconTrigger = scripts.beaconTrigger ? String(scripts.beaconTrigger).trim() : '';
    const beaconDeprovision = scripts.beaconDeprovision ? String(scripts.beaconDeprovision).trim() : '';
    const declared = [beaconProvision, beaconTrigger, beaconDeprovision].filter(Boolean).length;
    if (declared > 0 && declared < 3) {
      throw new Error(
        `Component ${componentKey} must declare thonnas.infra_provider beaconProvision, beaconTrigger and beaconDeprovision together (found ${declared} of 3).`,
      );
    }
    return {
      plan,
      apply,
      destroy,
      ...(identityAssume ? { identityAssume } : {}),
      ...(release ? { release } : {}),
      ...(rollback ? { rollback } : {}),
      ...(history ? { history } : {}),
      ...(declared === 3 ? { beaconProvision, beaconTrigger, beaconDeprovision } : {}),
    };
  }
}


