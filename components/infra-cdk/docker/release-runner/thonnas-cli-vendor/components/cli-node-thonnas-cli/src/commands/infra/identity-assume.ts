import { InfraCommandBase } from './base';
import { GlobalOptions } from '../../lib/types';
import { Logger } from '../../lib/logger';

export interface InfraIdentityAssumeOptions extends GlobalOptions {
  env: string;
  component?: string;
}

// @intent Obtain a cloud session via provider identity.assume before config.resolve
export class InfraIdentityAssumeCommand extends InfraCommandBase {
  private readonly commandOptions: InfraIdentityAssumeOptions;

  private readonly transactionId = `infra-identity-assume-${Date.now()}`;

  constructor(options: InfraIdentityAssumeOptions) {
    super(options);
    this.commandOptions = options;
  }

  getCommandName(): string {
    return 'infra:identity-assume';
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
    const capable = providers.filter((provider) => provider.commandPrefixes.identityAssume);
    if (capable.length === 0) {
      throw new Error(
        'No infra provider exposes thonnas.infra_provider.identityAssume. Install/upgrade an infra package that contributes identity.assume.',
      );
    }

    const baseArgs = this.buildProviderArgs({
      env,
      projectRoot,
    });
    for (const provider of capable) {
      await this.runProviderScript(provider, 'identityAssume', baseArgs, undefined, {
        projectRoot,
        configEnv: env,
      });
    }

    Logger.success(`Identity assume completed for env "${env}" using ${capable.length} provider(s).`);
  }
}

