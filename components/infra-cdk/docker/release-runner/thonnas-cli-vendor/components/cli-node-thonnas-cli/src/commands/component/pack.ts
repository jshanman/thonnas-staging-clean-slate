/**
 * Component Pack Command — create .tgz tarball from previously built dist/ artifacts.
 *
 * Mechanical, deterministic operation. No AI provider required.
 * Designed for CI/CD pipelines.
 */

import { CommandBase } from '../../lib/command-base';
import { ModeGuard } from '../../lib/mode-guard';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageValidator } from '../../lib/package-validator';
import { PackageGenerator } from '../../lib/package-generator';
import { getPackageDistParts } from '../../lib/package-naming';
import { readPackageMonetization } from '../../lib/package-monetization-source';
import { createProgress } from '../../lib/progress';
import { formatPathForShellCopyPaste } from '../../lib/shell-display-path';
import * as fs from 'fs-extra';
import * as path from 'path';

export interface ComponentPackOptions {
  yes?: boolean;
  skipValidation?: boolean;
}

// @intent Orchestrate component pack pipeline: discover dist, validate, tarball, metadata with checksums
export class ComponentPackCommand extends CommandBase {
  private readonly componentPath: string;
  private readonly packOptions: ComponentPackOptions;

  constructor(options: GlobalOptions, componentPath: string, packOptions: ComponentPackOptions = {}) {
    super(options);
    this.componentPath = path.resolve(process.cwd(), componentPath);
    this.packOptions = packOptions;
  }

  getCommandName(): string {
    return 'component pack';
  }

  getTransactionId(): string {
    return `component-pack-${path.basename(this.componentPath)}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    // @intent Enforce workspace mode — pack is a workspace-only command
    const modeGuard = new ModeGuard();
    await modeGuard.requireWorkspaceMode(this.getCommandName());

    // Step 1: Validate component path exists
    if (!(await fs.pathExists(this.componentPath))) {
      const msg = `Component path does not exist: ${this.componentPath}`;
      OutputFormatter.error(msg);
      process.exitCode = 1;
      return;
    }

    const componentName = path.basename(this.componentPath);

    const progress = createProgress(this.options, `Packing ${componentName}...`);
    if (!this.options.quiet) {
      Logger.info(`Packing component: ${componentName}`);
      Logger.info(`  Path: ${formatPathForShellCopyPaste(this.componentPath)}`);
    }

    try {
      progress.start(`Packing ${componentName}...`);
      // Step 2: Discover dist/ directory
      if (!this.options.quiet) Logger.info('Step 1: Discovering dist/ artifacts...');
      const distDir = path.join(this.componentPath, 'dist');

      if (!(await fs.pathExists(distDir))) {
        OutputFormatter.error(
          `No dist/ directory found at ${distDir}. ` +
          `Run "thonnas component build ${path.basename(this.componentPath)}" first.`
        );
        process.exitCode = 1;
        return;
      }

      const sourcePkg = await fs.readJson(path.join(this.componentPath, 'thonnas-package.json'));
      const { scopeDir, packageDirName } = getPackageDistParts(sourcePkg);
      let packageDir = path.join(distDir, scopeDir, packageDirName);

      if (!(await fs.pathExists(packageDir))) {
        // Legacy fallback for artifacts created before scoped dist directories were introduced.
        const entries = await fs.readdir(distDir, { withFileTypes: true });
        const packageDirs = entries.filter(e => e.isDirectory());

        if (packageDirs.length === 0) {
          OutputFormatter.error(
            `dist/ directory is empty. Run "thonnas component build ${componentName}" first.`
          );
          process.exitCode = 1;
          return;
        }

        packageDir = path.join(distDir, packageDirs[0].name);
      }

      // Step 3: Validate dist package structure
      if (!this.options.quiet) Logger.info('Step 2: Validating dist package structure...');
      const requiredArtifacts = [
        'patches/manifest.json',
        'thonnas-package.json',
      ];
      const optionalArtifacts = [
        'patches/intent.md',
      ];

      const missingRequired: string[] = [];
      for (const artifact of requiredArtifacts) {
        if (!(await fs.pathExists(path.join(packageDir, artifact)))) {
          missingRequired.push(artifact);
        }
      }

      if (missingRequired.length > 0) {
        OutputFormatter.error(
          `dist/ package is missing required artifacts: ${missingRequired.join(', ')}. ` +
          `Run "thonnas component build ${componentName}" to regenerate.`
        );
        process.exitCode = 1;
        return;
      }

      // Step 4: Validate component (quality gate — L-36), skippable with --skip-validation
      if (!this.packOptions.skipValidation) {
        if (!this.options.quiet) Logger.info('Step 3: Validating component (quality gate)...');
        const validator = new PackageValidator();
        const validation = await validator.validate(this.componentPath);
        if (validation.errors.length > 0) {
          OutputFormatter.error(
            `Component validation failed (pack is the quality gate):\n` +
            validation.errors.map(e => `  - ${e.message}`).join('\n') +
            `\nFix validation errors before packing. Unlike "build", "pack" enforces strict validation.`
          );
          process.exitCode = 1;
          return;
        }
      } else {
        if (!this.options.quiet) Logger.info('Step 3: Skipping validation (--skip-validation)');
      }

      // Step 5: Create tarball
      if (!this.options.quiet) Logger.info('Step 4: Creating tarball...');
      const generator = new PackageGenerator();
      const tarballPath = await generator.createTarball(packageDir, distDir);

      // Step 6: Create metadata with checksums
      if (!this.options.quiet) Logger.info('Step 5: Creating metadata with checksums...');
      // @intent Read thonnas-package.json from dist to get name/version for metadata
      const distPkg = await fs.readJson(path.join(packageDir, 'thonnas-package.json'));
      const version = distPkg.version || '0.0.1';
      const patchCount = await this.countPatches(packageDir);
      // @intent Read from the publisher repo root (two levels up from components/{name}), never
      // from this.componentPath itself -- that nested thonnas-package.json is what ships verbatim.
      const monetization = await readPackageMonetization(path.resolve(this.componentPath, '..', '..'));

      const metadataPath = await generator.createMetadata(
        packageDir,
        tarballPath,
        componentName,
        distPkg.name,
        version,
        patchCount,
        monetization,
      );

      // Read metadata for output
      const metadata = await fs.readJson(metadataPath);
      const tarballStats = await fs.stat(tarballPath);

      progress.succeed(`Packed ${componentName}`);
      // Success output
      if (this.options.json) {
        OutputFormatter.success('Component packed successfully', {
          component: componentName,
          version,
          tarball: tarballPath,
          metadata: metadataPath,
          size: tarballStats.size,
          checksums: metadata.checksums,
          patchCount,
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Component "${componentName}" packed successfully`);
        Logger.info(
          `  Tarball: ${formatPathForShellCopyPaste(tarballPath)} (${(tarballStats.size / 1024).toFixed(1)} KB)`,
        );
        Logger.info(`  Metadata: ${formatPathForShellCopyPaste(metadataPath)}`);
        Logger.info(`  SHA-256: ${metadata.checksums.sha256}`);
        Logger.info(`  SHA-512: ${metadata.checksums.sha512.substring(0, 32)}...`);
        Logger.info('');
        Logger.info('Next step:');
        Logger.info(`  thonnas publish ${formatPathForShellCopyPaste(tarballPath)}`);
      }

      process.exitCode = 0;
    } catch (error: any) {
      progress.fail(`Pack failed: ${error.message}`);
      OutputFormatter.error(`Component pack failed: ${error.message}`);
      process.exitCode = 1;
    }
  }

  // @intent Count patch files in the dist package for metadata
  private async countPatches(packageDir: string): Promise<number> {
    const patchesRoot = path.join(packageDir, 'patches');
    if (!(await fs.pathExists(patchesRoot))) return 0;
    let count = 0;
    for (const setKind of ['initial', 'update']) {
      const dir = path.join(patchesRoot, setKind);
      if (!(await fs.pathExists(dir))) continue;
      const files = await fs.readdir(dir);
      count += files.filter((f) => f.endsWith('.patch')).length;
    }
    return count;
  }
}

