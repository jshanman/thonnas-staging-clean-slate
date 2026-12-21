import { OutputFormatter } from '../../lib/output-formatter';
import type { GlobalOptions } from '../../lib/types';
import {
  handleResolve,
  handleApply,
  handleSetup,
  handleGet,
  handleReset,
  handleBackup,
  handleRestore,
  handleUpdate,
} from '../../config/cli/handlers';
import type { ConfigHandlerResult, GetVarsResult } from '../../config/cli/handlers';

export interface ConfigResolveOptions {
  environments?: string[];
  outputDir?: string;
  /** Explicit infra component key to use for derivations (otherwise all infra components run) */
  infraKey?: string;
  /** Skip running infra derivations (use existing generated files) */
  skipInfraDerivations?: boolean;
  /** Regenerate filter(s): 'all', 'type:script', etc. Can be array for multiple filters (OR logic) */
  regenerate?: string | string[] | boolean;
  /** If true, show what would be regenerated without making changes */
  dryRun?: boolean;
  /** When true (default), fail on unresolved providers; when false, warn and skip */
  strict?: boolean;
  /** Git ref for deploy context (overrides THONNAS_GIT_TAG for this run) */
  gitTag?: string;
  /** Deploy namespace slug (overrides THONNAS_DEPLOY_SLUG for this run) */
  deploySlug?: string;
  /** When true, do not read/write generated values in project/config.json (set by CLI when deploy flags are present) */
  bypassGeneratedConfigCache?: boolean;
}

export interface ConfigApplyOptions {
  environments?: string[];
  dryRun?: boolean;
}

export interface ConfigSetupOptions {
  environments?: string[];
  nonInteractive?: boolean;
  inputFile?: string;
  /** Skip running config resolve after setup (default: false) */
  skipResolve?: boolean;
  /** Limit setup to one component key */
  component?: string;
}

export interface ConfigGetOptions {
  /** Environment name (e.g., 'development') */
  env?: string;
  /** Comma-separated list of variable names to get (env resolution); output JSON. */
  vars?: string;
  /** Single env var name; output raw value only (for piping). Mutually exclusive with vars. */
  var?: string;
  /** Single config key to read from component config (use with --component). */
  key?: string;
  /** Component key (e.g. cli-node-thonnas-cli). With --key, reads from that component's (or module's) thonnas-config.json. */
  component?: string;
  /** Module name (e.g. tm-docs). Requires --component. With --key, reads from component/module_path/module/thonnas-config.json. */
  module?: string;
}

export interface ConfigResetOptions {
  environments?: string[];
}

export interface ConfigBackupOptions {
  environments?: string[];
}

export interface ConfigRestoreOptions {
  environments?: string[];
}

export interface ConfigUpdateOptions {
  /** Secret key name to force-write (e.g. DATABASE_PASSWORD) */
  key: string;
  /** New value to write into the secrets provider */
  value: string;
  /** Environments to update (default: development) */
  environments?: string[];
  /** If set, only update for this component key */
  component?: string;
}

/** Result shape for config commands (resolve, apply, setup, reset, backup, restore, update) */
interface ConfigCommandResult {
  success?: boolean;
  message?: string;
  data?: unknown;
  outputDir?: string;
}

/**
 * Runs thonnas-config built-in handlers (inlined); no config provider discovery.
 */
export class ConfigCommandRunner {
  private readonly projectRoot: string;

  constructor(private readonly globalOptions: GlobalOptions) {
    this.projectRoot = this.globalOptions.projectRoot ?? process.cwd();
  }

  private context(payload: Record<string, unknown>) {
    return {
      projectRoot: this.projectRoot,
      globalOptions: this.globalOptions,
      ...payload,
    };
  }

  // @intent Route `thonnas config resolve` to inlined handleResolve
  async resolve(options: ConfigResolveOptions): Promise<void> {
    const result = await handleResolve(
      this.context({
        environments: options.environments,
        outputDir: options.outputDir,
        infraKey: options.infraKey,
        skipInfraDerivations: options.skipInfraDerivations,
        regenerate: options.regenerate,
        dryRun: options.dryRun,
        strict: options.strict,
        gitTag: options.gitTag,
        deploySlug: options.deploySlug,
        bypassGeneratedConfigCache: options.bypassGeneratedConfigCache,
      }),
    );
    this.handleResult('resolve', result);
  }

  // @intent Route `thonnas config apply` to inlined handleApply
  async apply(options: ConfigApplyOptions): Promise<void> {
    const result = await handleApply();
    this.handleResult('apply', result);
  }

  // @intent Route `thonnas config setup` to inlined handleSetup
  async setup(options: ConfigSetupOptions): Promise<void> {
    const result = await handleSetup(
      this.context({
        environments: options.environments,
        nonInteractive: options.nonInteractive,
        inputFile: options.inputFile,
        skipResolve: options.skipResolve,
        componentFilter: options.component,
      }),
    );
    this.handleResult('setup', result);
  }

  // @intent Route `thonnas config get` to inlined handleGet. With --key+--component or --var output raw value only (pipeable); otherwise output JSON.
  async get(options: ConfigGetOptions): Promise<void> {
    const vars = options.vars?.split(',').map((v) => v.trim()).filter(Boolean) ?? [];
    const result: GetVarsResult = await handleGet(
      this.context({
        env: options.env ?? 'development',
        vars,
        var: options.var,
        key: options.key,
        component: options.component,
        module: options.module,
      }),
    );
    if (options.var?.trim()) {
      console.log(result.resolved[options.var.trim()] ?? '');
    } else if (options.component && options.key) {
      console.log(result.resolved[options.key.trim()] ?? '');
    } else {
      console.log(JSON.stringify(result));
    }
  }

  // @intent Route `thonnas config update` to inlined handleUpdate; force-write secret into provider (rotate key)
  async update(options: ConfigUpdateOptions): Promise<void> {
    const result = await handleUpdate({
      projectRoot: this.projectRoot,
      key: options.key,
      value: options.value,
      environments: options.environments,
      component: options.component,
    });
    this.handleResult('update', result);
  }

  // @intent Route `thonnas config reset` to inlined handleReset
  async reset(options: ConfigResetOptions): Promise<void> {
    const result = await handleReset(
      this.context({ environments: options.environments }),
    );
    this.handleResult('reset', result);
  }

  // @intent Route `thonnas config backup` to inlined handleBackup
  async backup(options: ConfigBackupOptions): Promise<void> {
    const result = await handleBackup(
      this.context({ environments: options.environments }),
    );
    this.handleResult('backup', result);
  }

  // @intent Route `thonnas config restore` to inlined handleRestore
  async restore(options: ConfigRestoreOptions): Promise<void> {
    const result = await handleRestore(
      this.context({ environments: options.environments }),
    );
    this.handleResult('restore', result);
  }

  private handleResult(command: string, result?: ConfigHandlerResult): void {
    const success = result?.success !== false;
    const message = result?.message ?? `Config ${command} completed.`;
    if (!success) {
      throw new Error(message);
    }
    if (!this.globalOptions.quiet && message) {
      OutputFormatter.success(message);
    }
    if (!this.globalOptions.quiet && result?.outputDir) {
      OutputFormatter.info(`Artifacts written to: ${result.outputDir}`);
    }
    if (!this.globalOptions.quiet && result?.configCachePath) {
      OutputFormatter.info(`Config cache: ${result.configCachePath}`);
    }
    if (!this.globalOptions.quiet && result?.secretsSummary?.length) {
      for (const { env, providerId, count } of result.secretsSummary) {
        OutputFormatter.info(`Secrets (${env}): ${providerId}, ${count} written`);
      }
    }
  }
}

