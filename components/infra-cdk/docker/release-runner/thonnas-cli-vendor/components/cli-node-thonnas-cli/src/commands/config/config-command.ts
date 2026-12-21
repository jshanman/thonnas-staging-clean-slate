import { handleGetSecrets, formatSecretsEnv } from '../../config/cli/get-secrets';
import { handleBackend, formatBackend } from '../../config/cli/backend';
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
import { createPrompt } from '../../config/cli/handlers';
import { ConfigDoctor } from '../../config/doctor/config-doctor';
import { handleSetSecret } from '../../config/cli/set-secret';
import { handleGetSecret, formatGetSecret } from '../../config/cli/get-secret';
import { handleVerifySecrets, formatVerifySecrets } from '../../config/cli/verify-secrets';
import { handleDeleteSecret } from '../../config/cli/delete-secret';
import { assertValidDeploySlug } from '../../lib/validate-deploy-slug';

// @intent The deploy slug namespaces secrets ({project}/{env}/{slug}/{component}/{KEY}). The secrets provider reads it
// from THONNAS_DEPLOY_SLUG (same variable infra derivations already receive), so every config command that touches
// secrets applies --deploy-slug here before any provider call.
function applyDeploySlug(deploySlug?: string): void {
  const slug = deploySlug?.trim();
  if (!slug) return;
  assertValidDeploySlug(slug);
  process.env.THONNAS_DEPLOY_SLUG = slug;
}
import { handleMigrateSecrets } from '../../config/cli/migrate-secrets';
import { warnPlaintextSecrets } from '../../config/cli/plaintext-warning';
import { formatJson, formatTerminal } from '../../config/doctor/format';
import { DoctorError, exitCodeForReport } from '../../config/doctor/types';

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
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
  environments?: string[];
  nonInteractive?: boolean;
  inputFile?: string;
  /** Skip running config resolve after setup (default: false) */
  skipResolve?: boolean;
  /** Limit setup to one component key */
  component?: string;
}

export interface ConfigGetSecretsOptions {
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
  env?: string;
  component?: string;
  reveal?: boolean;
  format?: string;
}

export interface ConfigGetOptions {
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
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

export interface ConfigDoctorOptions {
  env?: string;
  component?: string;
  module?: string;
  /** Per-script timeout in seconds (1-600); overrides each script's declared timeout. */
  timeout?: string | number;
  json?: boolean;
  quiet?: boolean;
  strict?: boolean;
  yes?: boolean;
}

export interface ConfigSetSecretOptions {
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
  key: string;
  env?: string;
  component?: string;
  module?: string;
  stdin?: boolean;
  value?: string;
  verify?: boolean; // commander --no-verify sets verify:false
  json?: boolean;
}

export interface ConfigGetSecretOptions {
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
  key?: string;
  env?: string;
  component?: string;
  module?: string;
  json?: boolean;
}

export interface ConfigVerifyOptions {
  deploySlug?: string;
  env?: string;
  component?: string;
  json?: boolean;
}

export interface ConfigDeleteSecretOptions {
  /** Deploy slug namespacing secret names (sets THONNAS_DEPLOY_SLUG). */
  deploySlug?: string;
  key: string;
  env?: string;
  component?: string;
  module?: string;
  yes?: boolean;
  json?: boolean;
}

export interface ConfigMigrateSecretsOptions {
  env?: string;
  component?: string;
  module?: string;
  dryRun?: boolean;
  deleteSource?: boolean;
  yes?: boolean;
  json?: boolean;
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
    applyDeploySlug(options.deploySlug);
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
    applyDeploySlug(options.deploySlug);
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
    applyDeploySlug(options.deploySlug);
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

  // @intent Run `thonnas config doctor`: resolve every user-provided value without prompting, run trusted verify scripts, print the report, return the exit code (0 ok, 1 failed/missing, 2 usage, 3 no provider)
  async doctor(options: ConfigDoctorOptions): Promise<number> {
    let timeoutSeconds: number | undefined;
    if (options.timeout !== undefined) {
      timeoutSeconds = Number(options.timeout);
      if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) {
        throw new DoctorError('--timeout must be a whole number of seconds between 1 and 600.', 2);
      }
    }
    const json = options.json ?? this.globalOptions.json ?? false;
    const quiet = options.quiet ?? this.globalOptions.quiet ?? false;
    const yes = options.yes ?? this.globalOptions.yes ?? false;
    // Machine output must stay clean, so --json never prompts; trust then needs --yes.
    const nonInteractive = json || !process.stdin.isTTY || !!process.env.CI;
    const prompt = nonInteractive ? undefined : createPrompt();
    let report;
    try {
      report = await new ConfigDoctor({
        projectRoot: this.projectRoot,
        env: options.env ?? 'development',
        component: options.component,
        module: options.module,
        timeoutSeconds,
        strict: options.strict,
        yes,
        nonInteractive,
        prompt,
      }).run();
    } finally {
      prompt?.close?.();
    }
    if (json) {
      console.log(formatJson(report));
    } else if (!quiet) {
      console.log(formatTerminal(report));
    } else {
      const noisy = { ...report, results: report.results.filter((r) => r.status !== 'pass' && r.status !== 'skipped') };
      if (noisy.results.length > 0) console.log(formatTerminal(noisy));
    }
    await warnPlaintextSecrets({ projectRoot: this.projectRoot, env: options.env ?? 'development' });
    return exitCodeForReport(report, options.strict === true);
  }

  // @intent `thonnas config set-secret <key>`: hidden prompt or --stdin, stored through the env's provider (AC-5.1-5.4)
  async setSecret(options: ConfigSetSecretOptions): Promise<void> {
    applyDeploySlug(options.deploySlug);
    const json = options.json ?? this.globalOptions.json ?? false;
    const result = await handleSetSecret({
      projectRoot: this.projectRoot,
      key: options.key,
      env: options.env,
      component: options.component,
      module: options.module,
      stdin: options.stdin,
      value: options.value,
      noVerify: options.verify === false,
      json,
      nonInteractive: Boolean(this.globalOptions.yes) || json,
    });
    if (json) console.log(JSON.stringify({ schemaVersion: 1, ...result }));
  }

  // @intent `thonnas config get-secret [key]`: status only, never the value; exit 1 when something asked for is not set (AC-5.5)
  async getSecret(options: ConfigGetSecretOptions): Promise<number> {
    applyDeploySlug(options.deploySlug);
    const json = options.json ?? this.globalOptions.json ?? false;
    const result = await handleGetSecret({ projectRoot: this.projectRoot, key: options.key, env: options.env, component: options.component, module: options.module });
    if (json) console.log(JSON.stringify(result));
    else for (const line of formatGetSecret(result)) console.log(line);
    return result.results.length > 0 && !result.allSet ? 1 : 0;
  }

  // @intent `thonnas config verify`: required secrets for an environment are all set (presence only). Exit 0 all set, 1 something missing; an unreadable backend throws.
  async verifySecrets(options: ConfigVerifyOptions): Promise<number> {
    applyDeploySlug(options.deploySlug);
    const json = options.json ?? this.globalOptions.json ?? false;
    const result = await handleVerifySecrets({ projectRoot: this.projectRoot, env: options.env, component: options.component });
    if (json) console.log(JSON.stringify(result));
    else for (const line of formatVerifySecrets(result)) console.log(line);
    return result.allSet ? 0 : 1;
  }

  // @intent `thonnas config get --secrets --reveal [--format json|env]`: secret environment per component instance on stdout only (FEAT-018 phase 4).
  // Usage errors exit 2, an unreadable backend 3 (empty stdout), anything else 1.
  async getSecrets(options: ConfigGetSecretsOptions): Promise<void> {
    applyDeploySlug(options.deploySlug);
    const usage = (message: string): never => {
      throw Object.assign(new Error(message), { exitCode: 2 });
    };
    if (!options.reveal) usage('--secrets prints secret values and needs --reveal, so values are never shown by accident.');
    const format = (options.format ?? 'json').toLowerCase();
    if (format !== 'json' && format !== 'env') usage(`Unknown --format "${options.format}"; use json or env.`);
    if (format === 'env' && !options.component) usage('--format env needs --component <key> (one component per output).');
    const result = await handleGetSecrets({ projectRoot: this.projectRoot, env: options.env, component: options.component });
    process.stdout.write(`${format === 'env' ? formatSecretsEnv(result) : JSON.stringify(result)}\n`);
  }

  // @intent `thonnas config backend`: selected secret backend, what it needs running and whether it is ready (AC-6.9, 6.10); never reads a secret
  async backend(options: { env?: string; json?: boolean }): Promise<void> {
    const json = options.json ?? this.globalOptions.json ?? false;
    const result = await handleBackend({ projectRoot: this.projectRoot, env: options.env });
    if (json) process.stdout.write(`${JSON.stringify(result)}\n`);
    else for (const line of formatBackend(result)) console.log(line);
  }

  // @intent `thonnas config delete-secret <key>` (AC-5.6)
  async deleteSecret(options: ConfigDeleteSecretOptions): Promise<void> {
    applyDeploySlug(options.deploySlug);
    const json = options.json ?? this.globalOptions.json ?? false;
    const yes = options.yes ?? this.globalOptions.yes ?? false;
    const interactive = !json && !yes && Boolean(process.stdin.isTTY) && !process.env.CI;
    const prompt = interactive ? createPrompt() : undefined;
    try {
      const result = await handleDeleteSecret({
        projectRoot: this.projectRoot,
        key: options.key,
        env: options.env,
        component: options.component,
        module: options.module,
        yes,
        nonInteractive: !interactive,
        prompt,
        log: json ? () => undefined : undefined,
      });
      if (json) console.log(JSON.stringify({ schemaVersion: 1, ...result }));
    } finally {
      prompt?.close?.();
    }
  }

  // @intent `thonnas config migrate-secrets` (AC-6.5)
  async migrateSecrets(options: ConfigMigrateSecretsOptions): Promise<number> {
    const json = options.json ?? this.globalOptions.json ?? false;
    const yes = options.yes ?? this.globalOptions.yes ?? false;
    const interactive = !json && !yes && !options.dryRun && Boolean(process.stdin.isTTY) && !process.env.CI;
    const prompt = interactive ? createPrompt() : undefined;
    try {
      const result = await handleMigrateSecrets({
        projectRoot: this.projectRoot,
        env: options.env,
        component: options.component,
        module: options.module,
        dryRun: options.dryRun,
        deleteSource: options.deleteSource,
        yes,
        nonInteractive: !interactive,
        prompt,
        log: json ? () => undefined : undefined,
      });
      if (json) console.log(JSON.stringify(result));
      return result.counts.failed > 0 || result.counts.conflict > 0 ? 1 : 0;
    } finally {
      prompt?.close?.();
    }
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

