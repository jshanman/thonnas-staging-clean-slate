/**
 * Publish Command — upload a packed .tgz tarball to the Thonnas marketplace registry.
 *
 * Package-type agnostic: works with both component and module tarballs.
 * Requires workspace mode and a valid JWT token.
 */

import { CommandBase } from '../lib/command-base';
import { ModeGuard } from '../lib/mode-guard';
import { AuthTokenResolver } from '../lib/auth-token-resolver';
import { RegistryClient, RegistryError } from '../lib/registry-client';
import { resolveRegistryUrlForPublish } from '../lib/package-source-config';
import { Logger } from '../lib/logger';
import { OutputFormatter } from '../lib/output-formatter';
import { createProgress } from '../lib/progress';
import { formatPathForShellCopyPaste } from '../lib/shell-display-path';
import { GlobalOptions } from '../lib/types';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as tar from 'tar';
import { checkManifestScope } from '../lib/scope-check';
import { checkPackageName } from '../lib/package-scope';

export interface PublishOptions {
  yes?: boolean;
  /** @intent Override marketplace base URL without editing project/preferences/thonnas-cli.json */
  registry?: string;
}

// @intent Orchestrate publish pipeline: auth check, tarball validation, metadata read, upload to marketplace
export class PublishCommand extends CommandBase {
  private readonly tarballPath: string;
  private readonly publishOptions: PublishOptions;

  constructor(options: GlobalOptions, tarballPath: string, publishOptions: PublishOptions = {}) {
    super(options);
    this.tarballPath = path.resolve(process.cwd(), tarballPath);
    this.publishOptions = publishOptions;
  }

  getCommandName(): string {
    return 'publish';
  }

  getTransactionId(): string {
    return `publish-${path.basename(this.tarballPath)}-${Date.now()}`;
  }

  // @intent Allow CI publish from a package clone when registry and token are set
  private canPublishOutsideWorkspace(): boolean {
    const registry = (
      this.publishOptions.registry ||
      process.env.THONNAS_REGISTRY_URL ||
      process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL ||
      ''
    ).trim();
    const token = (process.env.THONNAS_REGISTRY_AUTH_TOKEN || '').trim();
    return Boolean(registry && token);
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    // @intent Skip workspace mode when CI supplies registry URL plus auth token
    if (!this.canPublishOutsideWorkspace()) {
      const modeGuard = new ModeGuard();
      await modeGuard.requireWorkspaceMode(this.getCommandName());
    }

    // @intent Fail fast if no auth token available (AC-WS-7.2, AC-WS-7.5)
    const token = await AuthTokenResolver.requireToken();

    // @intent Validate tarball file exists and has correct extension
    if (!(await fs.pathExists(this.tarballPath))) {
      OutputFormatter.error(`Tarball not found: ${this.tarballPath}`);
      process.exitCode = 1;
      return;
    }

    if (!this.tarballPath.endsWith('.tgz')) {
      OutputFormatter.error(
        `Invalid file type: expected .tgz tarball, got "${path.extname(this.tarballPath)}"`
      );
      process.exitCode = 1;
      return;
    }

    const progress = createProgress(this.options, 'Publishing...');
    try {
      // @intent Read package metadata from .meta.json sidecar or tarball name
      const metadata = await this.resolveMetadata();
      if (!metadata) {
        process.exitCode = 1;
        return;
      }

      const registryUrl = resolveRegistryUrlForPublish({
        cwd: process.cwd(),
        cliOverride: this.publishOptions.registry,
      });
      const packageName = `@${metadata.scope}/${metadata.name}`;

      // @intent Tarball package.json must agree with the sidecar before anything is uploaded (AC-4.4)
      const inner = await this.readTarballPackageName();
      if (inner && inner !== packageName) {
        progress.fail('Publish stopped');
        OutputFormatter.error(
          `The package name differs inside the tarball: the sidecar says ${packageName} but the tarball's package.json says ${inner}. Rebuild the package so both agree.`
        );
        process.exitCode = 1;
        return;
      }

      // @intent Ask the marketplace which namespaces this developer owns; offline means warn and continue (AC-4.2, AC-4.3)
      const verdict = await checkManifestScope(packageName, { registryUrl });
      if (!verdict.ok) {
        progress.fail('Publish stopped');
        OutputFormatter.error(verdict.message);
        process.exitCode = 1;
        return;
      }
      if (verdict.warning && !this.options.quiet) Logger.warn(verdict.warning);

      if (!this.options.quiet) {
        Logger.info(`Publishing: ${packageName}@${metadata.version}`);
        Logger.info(`  Tarball: ${formatPathForShellCopyPaste(this.tarballPath)}`);
        Logger.info(`  Registry: ${registryUrl}`);
      }

      // @intent Confirmation prompt unless --yes flag (AC-AI-1.1)
      if (!this.publishOptions.yes && !this.options.yes && !this.options.json) {
        const readline = await import('readline');
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        const answer = await new Promise<string>(resolve => {
          rl.question(`Publish ${packageName}@${metadata.version} to ${registryUrl}? [y/N] `, resolve);
        });
        rl.close();
        if (answer.toLowerCase() !== 'y') {
          if (!this.options.quiet) Logger.info('Publish cancelled.');
          return;
        }
      }

      // @intent Upload tarball via RegistryClient (AC-WS-7.1)
      const client = new RegistryClient({
        registryUrl: registryUrl,
        authToken: token,
        timeout: 120000,
      });

      progress.start('Uploading tarball...');
      const result = await client.publishPackage(this.tarballPath, metadata, {
        onProgress: (percent) => {
          if (!this.options.quiet && !this.options.json) {
            Logger.debug(`Upload progress: ${percent}%`);
          }
        },
      });
      progress.succeed('Published');

      // @intent Display success output (AC-WS-7.4)
      if (this.options.json) {
        OutputFormatter.success('Package published successfully', {
          package: result.package,
          version: result.version,
          registryUrl: result.registryUrl,
          listingState: result.listingState,
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Published ${result.package}@${result.version}`);
        Logger.info(`  Registry: ${result.registryUrl}`);
        // @intent Phase 8 -- tell the user whether their package is actually live or sitting
        // in the admin-approval queue, instead of leaving a publisher-role user with no way to
        // know. Silent (no extra line) when the registry doesn't report a listingState.
        if (result.listingState === 'installable') {
          Logger.info('  Status: pending approval');
        } else if (result.listingState === 'listed') {
          Logger.info('  Status: published');
        }
      }
    } catch (error: any) {
      progress.fail('Publish failed');
      this.handlePublishError(error);
    }
  }

  // @intent Extract name/version/monetization from .meta.json sidecar or tarball filename
  private async resolveMetadata(): Promise<{ name: string; version: string; scope?: string; monetization?: Record<string, unknown> } | null> {
    const metaPath = this.tarballPath.replace(/\.tgz$/, '.meta.json');

    if (await fs.pathExists(metaPath)) {
      try {
        const meta = await fs.readJson(metaPath);
        // @intent Passed through verbatim, unvalidated -- the server decides what it recognizes.
        const monetization = meta.monetization && typeof meta.monetization === 'object' ? meta.monetization : undefined;
        if (meta.name && meta.version) {
          // @intent Parse scoped name (@scope/pkg) to avoid double-prefix in publish URL
          const scopedMatch = String(meta.name).match(/^@([^/]+)\/(.+)$/);
          if (scopedMatch) {
            const checked = checkPackageName(meta.name);
            if (!checked.ok) {
              OutputFormatter.error(checked.message);
              return null;
            }
            return { name: checked.name, version: meta.version, scope: checked.scope, monetization };
          }
          // @intent No default scope (AC-4.6): an unscoped sidecar needs an explicit scope field, else it is an error
          if (typeof meta.scope === 'string' && meta.scope) {
            const checked = checkPackageName(`@${meta.scope}/${meta.name}`);
            if (!checked.ok) {
              OutputFormatter.error(checked.message);
              return null;
            }
            return { name: checked.name, version: meta.version, scope: checked.scope, monetization };
          }
          // the same lookup as a scoped name: the message then lists the namespaces this developer owns
          const unscoped = await checkManifestScope(meta.name, {
            registryUrl: resolveRegistryUrlForPublish({ cwd: process.cwd(), cliOverride: this.publishOptions.registry }),
          });
          OutputFormatter.error(unscoped.ok ? `The package "${meta.name}" has no scope.` : unscoped.message);
          return null;
        }
      } catch {
        Logger.debug(`Failed to read .meta.json at ${metaPath}, falling back to filename`);
      }
    }

    // Fallback: parse from tarball filename (e.g., "api-nest-1.0.0.tgz")
    const basename = path.basename(this.tarballPath, '.tgz');
    const versionMatch = basename.match(/^(.+)-(\d+\.\d+\.\d+.*)$/);
    if (versionMatch) {
      // @intent The filename carries no scope, and there is no default one (AC-4.6)
      OutputFormatter.error(
        `"${path.basename(this.tarballPath)}" has no .meta.json sidecar, so its scope is unknown. ` +
        `Build it with thonnas component/module/lib build, which writes the sidecar with an @scope/name.`
      );
      return null;
    }

    OutputFormatter.error(
      `Cannot determine package name and version from "${path.basename(this.tarballPath)}". ` +
      `Provide a .meta.json sidecar or use the naming convention: {name}-{version}.tgz`
    );
    return null;
  }

  // @intent Read the package name from the tarball's own package.json (AC-4.4); undefined when it has none
  private async readTarballPackageName(): Promise<string | undefined> {
    let found: string | undefined;
    try {
      await tar.t({
        file: this.tarballPath,
        onReadEntry: (entry: any) => {
          const p = String(entry.path).replace(/^\.\//, '');
          if (/^[^/]+\/package\.json$/.test(p) || /^@[^/]+\/[^/]+\/package\.json$/.test(p)) {
            const chunks: Buffer[] = [];
            entry.on('data', (c: Buffer) => chunks.push(c));
            entry.on('end', () => {
              try {
                const n = JSON.parse(Buffer.concat(chunks).toString('utf8')).name;
                if (typeof n === 'string' && !found) found = n;
              } catch { /* an unreadable package.json is the server's to judge */ }
            });
          } else {
            entry.resume();
          }
        },
      });
    } catch {
      return undefined;
    }
    return found;
  }

  // @intent Map publish errors to user-friendly messages (AC-WS-7.5, AC-WS-7.6)
  private handlePublishError(error: any): void {
    if (error instanceof RegistryError) {
      if (error.code) {
        OutputFormatter.error(error.message);
      } else if (error.statusCode === 409) {
        OutputFormatter.error(error.message);
      } else if (error.statusCode === 401 || error.statusCode === 403) {
        OutputFormatter.error('Authentication failed. Run `thonnas login` to re-authenticate.');
      } else if (error.statusCode === 502 || error.statusCode === 503) {
        OutputFormatter.error('Registry backend unavailable. Try again later or check `thonnas doctor`.');
      } else {
        OutputFormatter.error('Publish failed', error);
      }
    } else if (error.message?.includes('Authentication required') || error.message?.includes('expired')) {
      OutputFormatter.error(error.message);
    } else {
      OutputFormatter.error('Publish failed', error);
    }
    process.exitCode = 1;
  }
}

