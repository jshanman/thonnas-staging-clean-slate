/**
 * @usecase Project@1.0.0
 * @action report_deployment
 */
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';
import type { BeaconProviderStatus } from '../../lib/project-link/beacon-provisioner';
import { InfraCommandBase, InfraProviderInfo } from './base';

/** Choose the provider that owns the beacon: the first that declares the three commands. */
export function pickBeaconProvider(providers: InfraProviderInfo[]): { status: BeaconProviderStatus; provider?: InfraProviderInfo } {
  const capable = providers.find((p) => p.commandPrefixes.beaconProvision && p.commandPrefixes.beaconDeprovision && p.commandPrefixes.beaconTrigger);
  if (capable) return { status: 'capable', provider: capable };
  const releasing = providers.filter((p) => p.commandPrefixes.release);
  if (releasing.length === 0) return { status: 'no_infra' };
  if (releasing.every((p) => p.beacon === 'not-applicable')) return { status: 'not_applicable' };
  return { status: 'missing' };
}

/**
 * FEAT-010 phase 3: runs the provider's beacon commands. A small public face on the protected provider discovery and spawning of the infra
 * command base, so the release and destroy commands (which are not infra commands) can use them.
 */
export class BeaconHooks extends InfraCommandBase {
  constructor(options: GlobalOptions = {}) {
    super(options);
  }

  getCommandName(): string {
    return 'beacon';
  }

  getTransactionId(): string {
    return `beacon-${Date.now()}`;
  }

  async execute(): Promise<void> {
    /* used through resolve() and run() */
  }

  // @intent Every infra provider of the project (the conformance command picks one by key)
  async listProviders(projectRoot: string, componentFilter?: string): Promise<InfraProviderInfo[]> {
    return this.discoverInfraProviders(projectRoot, componentFilter);
  }

  // @intent Which provider owns the beacon; discovery problems read as "no infra provider", never as an error
  async resolve(projectRoot: string): Promise<{ status: BeaconProviderStatus; provider?: InfraProviderInfo }> {
    try {
      return pickBeaconProvider(await this.discoverInfraProviders(projectRoot));
    } catch (error) {
      if (error instanceof Error && /No infra providers? (found|matched)/.test(error.message)) return { status: 'no_infra' };
      throw error;
    }
  }

  async run(
    provider: InfraProviderInfo,
    script: 'beaconProvision' | 'beaconTrigger' | 'beaconDeprovision',
    args: string[],
    projectRoot: string,
    env: string,
    extraEnv?: Record<string, string>,
  ): Promise<void> {
    await this.runProviderScript(provider, script, args, undefined, { projectRoot, configEnv: env }, extraEnv);
  }

  // @intent Remove the production beacon after a FULL production destroy; a failure only warns
  async deprovision(projectRoot: string, configEnv: string): Promise<void> {
    try {
      const { status, provider } = await this.resolve(projectRoot);
      if (status !== 'capable' || !provider) return;
      await this.run(provider, 'beaconDeprovision', ['--env', 'production', '--project-root', projectRoot], projectRoot, configEnv);
    } catch (error) {
      Logger.warn(`Deployment beacon not removed (${error instanceof Error ? error.message : String(error)}). Run the provider's beaconDeprovision again.`);
    }
  }
}

