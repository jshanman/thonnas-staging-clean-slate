import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'fs-extra';
import { Logger } from './logger';
import { PackageParser } from './package-parser';
import type { GlobalOptions, ThonnasPackage } from './types';
import { getLibsDir } from './thonnas-paths';

// @intent Load handler by path; CJS build uses require(path), which does not accept file:// URLs.
declare const __filename: string;
const requireFromPath = createRequire(__filename);

function isSea(): boolean {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

export interface DbMigrateCommandPayload {
  projectRoot: string;
  /** Merge into env when spawning migration tools (THONNAS_PROJECT_ROOT, THONNAS_CLI_VERSION, THONNAS_PROJECT_NAME) */
  thonnasChildEnv?: Record<string, string>;
  globalOptions: GlobalOptions;
  [key: string]: unknown;
}

export interface DbMigrateCommandResult {
  success?: boolean;
  message?: string;
  data?: unknown;
}

export type DbMigrateCommandHandler =
  | ((payload: DbMigrateCommandPayload) => Promise<DbMigrateCommandResult> | DbMigrateCommandResult)
  | ((payload: any) => any);

type DbMigrateHandlerMap = { 'db-migrate'?: DbMigrateCommandHandler };

// @intent Locate and load db-migrate implementation handlers declared in thonnas-package metadata
export class DbMigrateHandlerRegistry {
  private handlerCache: Map<string, DbMigrateHandlerMap> = new Map();

  constructor(private readonly projectRoot: string = process.cwd()) {}

  // @intent Public entrypoint for retrieving db-migrate handler
  async getHandler(): Promise<DbMigrateCommandHandler> {
    const { handlers } = await this.loadHandlers();
    const handler = handlers['db-migrate'];
    if (!handler) {
      throw new Error(`db-migrate implementation missing "db-migrate" handler`);
    }
    return handler;
  }

  // @intent Load and cache handler references declared by the dbmigrate implementation
  private async loadHandlers(): Promise<{ handlers: DbMigrateHandlerMap; implementation: string }> {
    const implementation = await this.resolveDbMigrateImplementationKey();

    if (this.handlerCache.has(implementation)) {
      return { handlers: this.handlerCache.get(implementation)!, implementation };
    }

    const componentDir = await this.resolveComponentDir(implementation);
    const componentPackage = await this.loadComponentPackage(componentDir);
    const handlerSpec = componentPackage.thonnas?.['config.thonnas.handlers'] as Record<string, string> | undefined;
    const dbMigrateSpec = handlerSpec?.['db-migrate'];

    if (!dbMigrateSpec) {
      throw new Error(
        `Component "${implementation}" does not declare db-migrate handler under thonnas["config.thonnas.handlers"].`,
      );
    }

    const handler = await this.importHandler(componentDir, dbMigrateSpec, 'db-migrate', implementation);
    const map: DbMigrateHandlerMap = { 'db-migrate': handler };
    this.handlerCache.set(implementation, map);
    return { handlers: map, implementation };
  }

  // @intent Determine which component should handle db-migrate (separate from config implementation)
  private async resolveDbMigrateImplementationKey(): Promise<string> {
    if (process.env.THONNAS_DB_MIGRATE_IMPLEMENTATION) {
      return process.env.THONNAS_DB_MIGRATE_IMPLEMENTATION;
    }
    return 'dbmigrate-thonnas';
  }

  // @intent Prefer a lib tree under .thonnas/libs/{key}, then components/{key}; both need thonnas-package.json
  private async resolveComponentDir(implementationKey: string): Promise<string> {
    const normalizedKey = this.normalizeImplementationKey(implementationKey);
    const libDir = path.join(getLibsDir(this.projectRoot), normalizedKey);
    const componentDir = path.join(this.projectRoot, 'components', normalizedKey);
    const libOk = await this.isPackageDir(libDir);
    const componentOk = await this.isPackageDir(componentDir);
    if (libOk) {
      if (componentOk) {
        Logger.warn(
          `db-migrate: using lib at ${libDir}; ignoring component at ${componentDir}`,
        );
      }
      return libDir;
    }
    if (componentOk) {
      return componentDir;
    }
    throw new Error(
      `db-migrate implementation "${implementationKey}" not found at ${libDir} or ${componentDir}. ` +
        `Run \`thonnas lib ci\` if the handler is published as a lib, or install the component.`,
    );
  }

  private async isPackageDir(dir: string): Promise<boolean> {
    if (!(await fs.pathExists(dir))) {
      return false;
    }
    return fs.pathExists(path.join(dir, 'thonnas-package.json'));
  }

  // @intent Normalize implementation identifiers (package name vs. component key)
  private normalizeImplementationKey(key: string): string {
    if (key.startsWith('@')) {
      const parts = key.split('/');
      return parts[1] ?? key;
    }
    return key;
  }

  // @intent Load a component's thonnas-package.json for handler metadata
  private async loadComponentPackage(componentDir: string): Promise<ThonnasPackage> {
    const thonnasPackage = path.join(componentDir, 'thonnas-package.json');
    if (await fs.pathExists(thonnasPackage)) {
      return PackageParser.parseThonnasPackage(thonnasPackage);
    }

    throw new Error(
      `Component at ${componentDir} is missing thonnas-package.json. Add metadata so the CLI can locate handler scripts.`,
    );
  }

  // @intent Dynamically import a handler module and extract the requested command function
  private async importHandler(
    componentDir: string,
    spec: string,
    command: string,
    implementationKey: string,
  ): Promise<DbMigrateCommandHandler> {
    const { file, exportName } = this.parseHandlerSpecifier(spec);
    const handlerPath = path.resolve(componentDir, file);
    if (!(await fs.pathExists(handlerPath))) {
      // @intent A fresh marketplace install ships source only (dist/ is gitignored like any other
      // build output, same convention every other component follows) -- nothing else in the
      // install/start pipeline ever runs this component's own build, so the first db-migrate call
      // in a brand-new project always hit a missing dist/cli/handlers.js until now. Build once,
      // on demand, instead of requiring every consumer (dbt-mongo-init, dbt-postgres-init, ...) to
      // carry its own "build dbmigrate-thonnas first" step.
      await this.buildComponentForHandler(componentDir, implementationKey);
    }
    if (!(await fs.pathExists(handlerPath))) {
      throw new Error(
        `Handler "${spec}" for command "${command}" not found for implementation "${implementationKey}" ` +
          `even after attempting to build it at ${componentDir}.`,
      );
    }

    try {
      let imported: Record<string, unknown>;
      if (isSea()) {
        const requireFromDisk = createRequire(path.join(componentDir, 'package.json'));
        imported = requireFromDisk(handlerPath) as Record<string, unknown>;
      } else {
        imported = requireFromPath(handlerPath) as Record<string, unknown>;
      }
      const candidate = this.pickExport(imported, exportName, command);
      if (typeof candidate !== 'function') {
        throw new Error('Handler export is not a function');
      }
      return candidate as DbMigrateCommandHandler;
    } catch (error) {
      const reason = error as Error;
      Logger.debug(`Failed to load handler "${spec}" for "${implementationKey}": ${reason.message}`);
      throw new Error(
        `Unable to load handler "${spec}" for command "${command}" from implementation "${implementationKey}": ${reason.message}`,
      );
    }
  }

  // @intent Build an installed implementation component on first use when its declared handler
  // file is missing -- `npm install` (node_modules is never shipped) then the component's own
  // `npm run build`. Swallows build failures here; the caller re-checks for the handler file and
  // raises its own clear error either way, so a build-script problem still surfaces actionably.
  private async buildComponentForHandler(componentDir: string, implementationKey: string): Promise<void> {
    const packageJsonPath = path.join(componentDir, 'package.json');
    if (!(await fs.pathExists(packageJsonPath))) {
      return;
    }
    const pkg = await fs.readJson(packageJsonPath).catch(() => undefined);
    if (!pkg?.scripts?.build) {
      return;
    }
    Logger.info(`db-migrate: building implementation "${implementationKey}" at ${componentDir}...`);
    try {
      execSync('npm install', { cwd: componentDir, stdio: 'inherit' });
      execSync('npm run build', { cwd: componentDir, stdio: 'inherit' });
    } catch (error) {
      Logger.debug(`db-migrate: build attempt for "${implementationKey}" failed: ${(error as Error).message}`);
    }
  }

  // @intent Parse "path#export" handler specifiers into file + export tokens
  private parseHandlerSpecifier(spec: string): { file: string; exportName?: string } {
    if (spec.includes('#')) {
      const [file, exportName] = spec.split('#');
      return { file, exportName };
    }
    return { file: spec };
  }

  // @intent Resolve the correct function export regardless of module format (ESM vs. CJS)
  private pickExport(moduleNamespace: Record<string, any>, exportName: string | undefined, command: string) {
    if (exportName) {
      if (moduleNamespace[exportName]) {
        return moduleNamespace[exportName];
      }
      if (moduleNamespace.default && moduleNamespace.default[exportName]) {
        return moduleNamespace.default[exportName];
      }
    }
    if (typeof moduleNamespace.default === 'function') {
      return moduleNamespace.default;
    }
    if (moduleNamespace.default && moduleNamespace.default[command]) {
      return moduleNamespace.default[command];
    }
    return moduleNamespace[command];
  }
}


