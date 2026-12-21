/**
 * @usecase Project@1.0.0
 * @action report_deployment
 *
 * FEAT-010 phase 3 (AC-10.2, AC-10.3, AC-10.4): `thonnas infra apply` for production creates or updates the ONE beacon of the project's
 * production environment (the provider's `beaconProvision`). The beacon exists whenever the infrastructure does; a later release only tells it
 * which deployment is live (`beaconTrigger`, see beacon-trigger.ts).
 *
 *   - It never throws: the infrastructure has already been applied and the command's exit code is its own. A failure is one warning.
 *   - It only runs for a full production apply that is not a dry run, for a project that is linked to the marketplace (the secret is per project).
 *   - The beacon secret travels only in the environment variable THONNAS_BEACON_SECRET of the provider process: never in an argument, a log
 *     line or a result.
 *   - An infra provider that does not declare the beacon still applies, silently here: the release prints the lease-by-release warning.
 */
import { AuthTokenResolver } from '../auth-token-resolver';
import { Logger } from '../logger';
import { PackageSourceConfigManager } from '../package-source-config';
import { BeaconSecretStore } from './beacon-secret-store';
import { isProductionEnv } from './deploy-gate';
import { findLinkedProject } from './ensure-linked';

export const BEACON_SECRET_ENV = 'THONNAS_BEACON_SECRET';

/** What the provider discovery found for the beacon (decided by the caller, which owns provider discovery). */
export type BeaconProviderStatus = 'capable' | 'not_applicable' | 'missing' | 'no_infra';

export type BeaconProvisionSkipReason = 'not_production' | 'dry_run' | 'partial' | 'not_linked' | 'not_applicable' | 'no_infra' | 'missing' | 'failed';

export type BeaconProvisionResult = { provisioned: true } | { provisioned: false; reason: BeaconProvisionSkipReason; warning?: string };

export interface BeaconProvisionerOptions {
  /** The environment as typed (`prod` is production). */
  env: string;
  dryRun?: boolean;
  json?: boolean;
  quiet?: boolean;
  /** A partial apply (one component, some strategies or targets) leaves the beacon alone. */
  partial?: boolean;
  root: string;
  /** Which provider can do it; injected because provider discovery belongs to the infra command base. */
  resolveProvider: () => Promise<BeaconProviderStatus>;
  /** Runs `beaconProvision` on the chosen provider with the given arguments and extra child environment. */
  runProvision: (args: string[], extraEnv: Record<string, string>) => Promise<void>;
  /** The marketplace project id; default: the project of `root`, found by name at the configured marketplace (cached, else asked for when signed in). */
  projectId?: () => string | undefined | Promise<string | undefined>;
  secrets?: BeaconSecretStore;
  out?: { warn: (message: string) => void; info: (message: string) => void };
}

export class BeaconProvisioner {
  private readonly out: NonNullable<BeaconProvisionerOptions['out']>;

  constructor(private readonly options: BeaconProvisionerOptions) {
    // same rules as the deployment reporter: --quiet keeps only warnings (on stderr), --json prints nothing of its own
    this.out = options.out ?? {
      warn: (m) => {
        if (options.json) return;
        if (options.quiet) process.stderr.write(`WARN: ${m}\n`);
        else Logger.warn(m);
      },
      info: (m) => {
        if (!options.json && !options.quiet) Logger.info(m);
      },
    };
  }

  // @intent Create or update the production beacon after an apply; every problem is a warning
  async provision(): Promise<BeaconProvisionResult> {
    try {
      return await this.run();
    } catch (error) {
      const warning = `Deployment beacon not created or updated (${error instanceof Error ? error.message : String(error)}). The infrastructure was applied; run \`thonnas infra apply --env production\` again to retry. Until the beacon exists, production deployments earn only while releases renew their lease.`;
      this.out.warn(warning);
      return { provisioned: false, reason: 'failed', warning };
    }
  }

  private async projectOfRoot(): Promise<string | undefined> {
    const registryUrl = PackageSourceConfigManager.getInstance().getRegistryUrl();
    return (await findLinkedProject({ root: this.options.root, registryUrl, resolveToken: () => AuthTokenResolver.resolveToken() }))?.projectId;
  }

  private async run(): Promise<BeaconProvisionResult> {
    const { options } = this;
    if (!isProductionEnv(options.env)) return { provisioned: false, reason: 'not_production' };
    if (options.dryRun) return { provisioned: false, reason: 'dry_run' };
    if (options.partial) return { provisioned: false, reason: 'partial' };

    const projectId = await (options.projectId ?? (() => this.projectOfRoot()))();
    if (!projectId) return { provisioned: false, reason: 'not_linked' };

    const status = await options.resolveProvider();
    if (status === 'not_applicable') return { provisioned: false, reason: 'not_applicable' };
    if (status === 'no_infra') return { provisioned: false, reason: 'no_infra' };
    if (status === 'missing') return { provisioned: false, reason: 'missing' };

    const secret = (options.secrets ?? new BeaconSecretStore(options.root)).getOrCreate(projectId, 'production');
    await options.runProvision(['--env', 'production', '--project-root', options.root], { [BEACON_SECRET_ENV]: secret });
    this.out.info('Deployment beacon is in place for production.');
    return { provisioned: true };
  }
}

