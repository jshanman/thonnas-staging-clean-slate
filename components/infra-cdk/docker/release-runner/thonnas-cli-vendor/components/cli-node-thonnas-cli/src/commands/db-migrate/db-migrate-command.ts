import { OutputFormatter } from '../../lib/output-formatter';
import type { GlobalOptions } from '../../lib/types';
import {
  DbMigrateHandlerRegistry,
  DbMigrateCommandResult,
  DbMigrateCommandPayload,
  DbMigrateCommandHandler,
} from '../../lib/dbmigrate-handler-registry';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { buildThonnasScriptChildEnv } from '../../lib/thonnas-script-env';
import { resolveDeploySlug } from '../../lib/validate-deploy-slug';
import { checkResolvedDeploySlug } from '../../config/resolution/resolved-deploy-slug';

export interface DbMigrateOptions {
  environments?: string[];
  plan?: boolean;
  dryRun?: boolean;
  down?: number | boolean;
  redo?: boolean;
  status?: boolean;
  history?: boolean;
  initOnly?: boolean;
  component?: string;
  modulePath?: string;
  db?: string;
  lock?: boolean;
  /** Commander value of `--deploy-slug [slug]`: the deployment whose database to act on; falls back to THONNAS_DEPLOY_SLUG. */
  deploySlug?: string | boolean;
  seed?: boolean;
  // @intent Phase 6 (AC-11.2) -- clear a stale (or, with force, any) lock for the matched
  // entry/entries.
  unlock?: boolean;
  force?: boolean;
  generate?: {
    component: string;
    modulePath?: string;
    db: string;
    name?: string;
  };
}

// @intent Delegate db-migrate CLI command to dbmigrate implementation (separate from config commands)
export class DbMigrateCommandRunner {
  private readonly registry: DbMigrateHandlerRegistry;

  constructor(private readonly globalOptions: GlobalOptions, private readonly projectRoot: string = process.cwd()) {
    this.registry = new DbMigrateHandlerRegistry(this.projectRoot);
  }

  async run(options: DbMigrateOptions): Promise<void> {
    const handler: DbMigrateCommandHandler = await this.registry.getHandler();
    const projectRoot = findThonnasProjectRoot(this.projectRoot);
    const configEnv =
      (options.environments && options.environments.length > 0 ? options.environments[0] : undefined) ??
      process.env.THONNAS_ENV ??
      'development';
    // @intent Migrations read the env's resolved `.env.{env}` files, which hold one deployment's values. A named deploy slug
    // must be the one those files were resolved for; with none named, say which deployment is about to be migrated.
    const deploySlug = resolveDeploySlug(options.deploySlug);
    if (!options.generate) {
      const targetEnvs = options.environments && options.environments.length > 0 ? options.environments : [configEnv];
      for (const env of targetEnvs) {
        const recorded = await checkResolvedDeploySlug(projectRoot, env, deploySlug);
        if (!deploySlug && recorded) {
          OutputFormatter.warning(
            `The ${env} config files were last resolved for deploy slug "${recorded}"; db-migrate acts on that deployment. Run \`thonnas config resolve --env ${env}\` first to act on the unslugged one.`,
          );
        }
      }
    }
    // @intent Migrations target the local stack, so reuse the checkout's instance when it is registered
    const built = await buildThonnasScriptChildEnv(projectRoot, { configEnv, instance: 'read' });
    const thonnasChildEnv: Record<string, string> = {
      THONNAS_PROJECT_ROOT: built.THONNAS_PROJECT_ROOT,
      THONNAS_CLI_VERSION: built.THONNAS_CLI_VERSION,
    };
    if (built.THONNAS_PROJECT_NAME) {
      thonnasChildEnv.THONNAS_PROJECT_NAME = built.THONNAS_PROJECT_NAME;
    }
    if (deploySlug) thonnasChildEnv.THONNAS_DEPLOY_SLUG = deploySlug;
    if (built.THONNAS_INSTANCE) {
      thonnasChildEnv.THONNAS_INSTANCE = built.THONNAS_INSTANCE;
      thonnasChildEnv.THONNAS_INSTANCE_PRIMARY = built.THONNAS_INSTANCE_PRIMARY ?? 'false';
      // Host ports that moved off their defaults (FEAT-016 phase 2): migrations must reach the same database port the stack uses
      for (const [key, value] of Object.entries(built)) {
        if (value !== undefined && !(key in thonnasChildEnv) && /^[A-Z][A-Z0-9_]*$/.test(key)) {
          thonnasChildEnv[key] = value;
        }
      }
    }
    const context: DbMigrateCommandPayload = {
      projectRoot,
      thonnasChildEnv,
      globalOptions: this.globalOptions,
      // @intent The handler defaults to "development" when no environment is passed, which made a container started with THONNAS_ENV=beta resolve
      // its variables from .env.development (absent there) and fail; hand it the environment already worked out above.
      environments: options.environments && options.environments.length > 0 ? options.environments : [configEnv],
      plan: options.plan,
      dryRun: options.dryRun,
      down: options.down,
      redo: options.redo,
      status: options.status,
      history: options.history,
      initOnly: options.initOnly,
      component: options.component,
      modulePath: options.modulePath,
      db: options.db,
      lock: options.lock,
      seed: options.seed,
      unlock: options.unlock,
      force: options.force,
      generate: options.generate,
    };
    const result = await handler(context);
    this.handleResult(result);
  }

  private handleResult(result?: DbMigrateCommandResult): void {
    const success = result?.success !== false;
    const message = result?.message ?? `db-migrate completed.`;
    if (!success) {
      throw new Error(message);
    }
    if (!this.globalOptions.quiet && message) {
      OutputFormatter.success(message);
    }
  }
}


