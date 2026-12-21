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
  seed?: boolean;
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
    const built = await buildThonnasScriptChildEnv(projectRoot, { configEnv });
    const thonnasChildEnv: Record<string, string> = {
      THONNAS_PROJECT_ROOT: built.THONNAS_PROJECT_ROOT,
      THONNAS_CLI_VERSION: built.THONNAS_CLI_VERSION,
    };
    if (built.THONNAS_PROJECT_NAME) {
      thonnasChildEnv.THONNAS_PROJECT_NAME = built.THONNAS_PROJECT_NAME;
    }
    const context: DbMigrateCommandPayload = {
      projectRoot,
      thonnasChildEnv,
      globalOptions: this.globalOptions,
      environments: options.environments,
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


