/**
 * Discover command — find paths where a given filename exists under component roots and module dirs.
 * Works in any mode; uses CommandBase and OutputFormatter.
 * @intent Implement thonnas discover <filename> with optional --with-validation and --schema (AC-2.x).
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../lib/command-base';
import { readDiscoverCache, writeDiscoverCache } from '../lib/discover-cache';
import { discoverFilePaths, DiscoveredFileEntry } from '../lib/discovery';
import { Logger } from '../lib/logger';
import { OutputFormatter } from '../lib/output-formatter';
import { findThonnasProjectRoot } from '../lib/thonnas-project-root';
import { validateThonnasAi, validateWithSchema } from '../lib/thonnas-ai-validator';
import { GlobalOptions, PackageType } from '../lib/types';

const EMBEDDED_SCHEMA_FILENAME = 'thonnas-ai.json';

export interface DiscoverCommandOptions {
  withValidation?: boolean;
  schemaPath?: string;
  resetCache?: boolean;
  packageTypes?: PackageType[];
}

/**
 * Discover command: list paths where <filename> exists in component roots and module_path-derived dirs.
 */
export class DiscoverCommand extends CommandBase {
  private readonly filename: string;
  private readonly discoverOptions: DiscoverCommandOptions;

  constructor(
    options: GlobalOptions,
    filename: string,
    discoverOptions: DiscoverCommandOptions = {},
  ) {
    super(options);
    this.filename = filename;
    this.discoverOptions = discoverOptions;
  }

  getCommandName(): string {
    return 'discover';
  }

  getTransactionId(): string {
    return `discover-${this.filename}-${Date.now()}`;
  }

  /**
   * Resolve project root for discovery (uses global projectRoot when set).
   */
  private getProjectRoot(): string {
    const root = this.options.projectRoot ?? findThonnasProjectRoot(process.cwd());
    return root;
  }

  // @intent Build stable cache suffix for package-type filtered discovery
  private getCacheVariant(): string | undefined {
    const packageTypes = this.discoverOptions.packageTypes;
    if (!packageTypes || packageTypes.length === 0) return undefined;
    const normalized = [...new Set(packageTypes)].sort();
    if (normalized.join(',') === 'component,module') return undefined;
    return `types:${normalized.join(',')}`;
  }

  /**
   * Validate a single file and return validity. Uses embedded schema for thonnas-ai.json or --schema path.
   */
  private async validateFile(filePath: string): Promise<boolean> {
    const { withValidation, schemaPath } = this.discoverOptions;
    if (!withValidation) return true;

    let data: unknown;
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      data = JSON.parse(raw);
    } catch {
      return false;
    }

    if (this.filename === EMBEDDED_SCHEMA_FILENAME && !schemaPath) {
      const result = await validateThonnasAi(data);
      return result.valid;
    }
    if (schemaPath) {
      const result = await validateWithSchema(data, schemaPath);
      return result.valid;
    }
    // With validation but no embedded schema for this filename and no --schema
    return false;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    const projectRoot = this.getProjectRoot();
    const componentsDir = await fs.pathExists(
      path.join(projectRoot, 'components'),
    );
    if (!componentsDir) {
      const msg = 'No components directory found; run from a Thonnas project root.';
      if (this.options.json) {
        console.log(JSON.stringify({ ok: false, error: msg, paths: [] }));
      } else {
        OutputFormatter.error(msg);
      }
      process.exitCode = 1;
      return;
    }

    const { withValidation, schemaPath, resetCache, packageTypes } = this.discoverOptions;
    const cacheVariant = this.getCacheVariant();
    if (withValidation && this.filename !== EMBEDDED_SCHEMA_FILENAME && !schemaPath) {
      const msg = `No embedded schema for "${this.filename}". Use --schema <path> to validate.`;
      if (this.options.json) {
        console.log(JSON.stringify({ ok: false, error: msg, paths: [] }));
      } else {
        OutputFormatter.error(msg);
      }
      process.exitCode = 1;
      return;
    }

    let entries: DiscoveredFileEntry[] = [];
    let fromCache = false;
    if (!resetCache) {
      const cached = await readDiscoverCache(projectRoot, this.filename, cacheVariant);
      if (cached !== null) {
        entries = cached;
        fromCache = true;
      }
    }
    if (!fromCache) {
      try {
        entries = await discoverFilePaths(projectRoot, this.filename, { packageTypes });
        await writeDiscoverCache(projectRoot, this.filename, entries, cacheVariant);
      } catch (err) {
        Logger.error(`Discovery failed: ${(err as Error).message}`);
        if (this.options.json) {
          console.log(
            JSON.stringify({
              ok: false,
              error: (err as Error).message,
              paths: [],
            }),
          );
        } else {
          OutputFormatter.error('Discovery failed', err as Error);
        }
        process.exitCode = 1;
        return;
      }
    }

    if (withValidation && !fromCache) {
      for (const entry of entries) {
        try {
          entry.valid = await this.validateFile(entry.path);
        } catch {
          entry.valid = false;
        }
      }
    }

    if (this.options.json) {
      console.log(JSON.stringify(entries, null, 2));
    } else {
      for (const e of entries) {
        const line =
          e.valid !== undefined
            ? `${e.path} ${e.valid ? 'valid' : 'invalid'}`
            : e.path;
        console.log(line);
      }
    }
  }
}

