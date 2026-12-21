/**
 * Module Pack Command — create .tgz tarball from previously built module dist/ artifacts.
 *
 * Mechanical, deterministic operation. No AI provider required.
 * Designed for CI/CD pipelines.
 */

import { CommandBase } from '../../lib/command-base';
import { ModeGuard } from '../../lib/mode-guard';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageParser } from '../../lib/package-parser';
import { ModulePackageGenerator } from '../../lib/module-package-generator';
import { getPackageDistParts } from '../../lib/package-naming';
import { formatPathForShellCopyPaste } from '../../lib/shell-display-path';
import { readPackageMonetization } from '../../lib/package-monetization-source';
import * as fs from 'fs-extra';
import * as path from 'path';

export interface ModulePackOptions {
  yes?: boolean;
  distDir?: string;
}

// @intent Orchestrate module pack pipeline: discover dist, validate strict, tarball with checksums
export class ModulePackCommand extends CommandBase {
  private readonly moduleNameOrPath: string;
  private readonly packOptions: ModulePackOptions;

  constructor(options: GlobalOptions, moduleNameOrPath: string, packOptions: ModulePackOptions = {}) {
    super(options);
    this.moduleNameOrPath = moduleNameOrPath;
    this.packOptions = packOptions;
  }

  getCommandName(): string {
    return 'module pack';
  }

  getTransactionId(): string {
    return `module-pack-${this.moduleNameOrPath}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    // @intent Allow run from module repo root (where dist/ is) or workspace; skip strict workspace check (AC-5.1)
    const cwd = this.options.projectRoot ? path.resolve(this.options.projectRoot) : process.cwd();
    const hasModuleRepoLayout =
      (await fs.pathExists(path.join(cwd, 'components'))) &&
      (await fs.pathExists(path.join(cwd, 'thonnas-package.json')));
    if (!hasModuleRepoLayout) {
      const modeGuard = new ModeGuard();
      await modeGuard.requireWorkspaceMode(this.getCommandName());
    }

    // Step 1: Derive module name
    const moduleName = path.basename(this.moduleNameOrPath);

    if (!moduleName.startsWith('tm-')) {
      OutputFormatter.error(
        `Invalid module name "${moduleName}". Module names must start with "tm-" (marketplace modules).`
      );
      process.exitCode = 1;
      return;
    }

    if (!this.options.quiet) {
      Logger.info(`Packing module: ${moduleName}`);
    }

    try {
      // Step 2: Discover dist/ directory
      if (!this.options.quiet) Logger.info('Step 1: Discovering dist/ artifacts...');

      let packageDir: string | undefined;

      if (this.packOptions.distDir) {
        // @intent Use explicit --dist-dir override
        packageDir = path.resolve(process.cwd(), this.packOptions.distDir);
      } else {
        // @intent Module build writes dist/@scope/name-version based on thonnas-package.json name.
        const rootPkg = await fs.readJson(path.join(cwd, 'thonnas-package.json'));
        const { scopeDir, packageDirName } = getPackageDistParts(rootPkg);
        const expectedPackageDir = path.join(cwd, 'dist', scopeDir, packageDirName);
        if (await fs.pathExists(expectedPackageDir)) {
          packageDir = expectedPackageDir;
        } else {
          // Legacy fallback for artifacts created before scoped dist directories were introduced.
          const legacyDistBase = path.join(cwd, 'dist', '@thonnas');
          if (await fs.pathExists(legacyDistBase)) {
            const entries = await fs.readdir(legacyDistBase, { withFileTypes: true });
            const matchingDirs = entries.filter(
              e => e.isDirectory() && e.name.startsWith(`${moduleName}-`)
            );
            if (matchingDirs.length > 0) {
              packageDir = path.join(legacyDistBase, matchingDirs[0].name);
            }
          }
        }
      }

      if (!packageDir || !(await fs.pathExists(packageDir))) {
        OutputFormatter.error(
          `No dist/ artifacts found for module "${moduleName}". ` +
          `Run "thonnas module build ${moduleName}" first, or specify --dist-dir <path>.`
        );
        process.exitCode = 1;
        return;
      }

      // Step 3: Validate dist package structure
      if (!this.options.quiet) Logger.info('Step 2: Validating dist package structure...');

      const requiredArtifacts = [
        'patches/manifest.json',
        'thonnas-package.json',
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
          `Run "thonnas module build ${moduleName}" to regenerate.`
        );
        process.exitCode = 1;
        return;
      }

      // @intent Validate thonnas-package.json with strict parsing (quality gate per L-35)
      if (!this.options.quiet) Logger.info('Step 3: Validating module package (strict)...');
      const pkgPath = path.join(packageDir, 'thonnas-package.json');
      try {
        await PackageParser.parseThonnasPackage(pkgPath);
      } catch (validationError: any) {
        OutputFormatter.error(
          `Module package validation failed (pack enforces strict validation):\n` +
          `  ${validationError.message}\n` +
          `Fix the module's thonnas-package.json before packing.`
        );
        process.exitCode = 1;
        return;
      }

      // Step 4: Create tarball + metadata
      if (!this.options.quiet) Logger.info('Step 4: Creating tarball with checksums...');
      const distPkg = await fs.readJson(pkgPath);
      const moduleVersion = distPkg.version || '0.0.1';

      // @intent Read from the module repo root (cwd), never from packageDir (the staged dist/
      // dir that actually gets tarred) -- that root thonnas-package.json is never copied in.
      const monetization = await readPackageMonetization(cwd);

      const generator = new ModulePackageGenerator();
      const { tarballPath, metaPath } = await generator.createTarball(
        packageDir,
        moduleName,
        moduleVersion,
        distPkg.name,
        monetization,
      );

      // Read metadata for output
      const metadata = await fs.readJson(metaPath);
      const tarballStats = await fs.stat(tarballPath);

      // Success output
      if (this.options.json) {
        OutputFormatter.success('Module packed successfully', {
          module: moduleName,
          version: moduleVersion,
          tarball: tarballPath,
          metadata: metaPath,
          size: tarballStats.size,
          checksums: metadata.checksums,
        });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Module "${moduleName}" packed successfully`);
        Logger.info(
          `  Tarball: ${formatPathForShellCopyPaste(tarballPath)} (${(tarballStats.size / 1024).toFixed(1)} KB)`,
        );
        Logger.info(`  Metadata: ${formatPathForShellCopyPaste(metaPath)}`);
        Logger.info(`  SHA-256: ${metadata.checksums.sha256}`);
        Logger.info(`  SHA-512: ${metadata.checksums.sha512.substring(0, 32)}...`);
        Logger.info('');
        Logger.info('Next step:');
        Logger.info(`  thonnas publish ${formatPathForShellCopyPaste(tarballPath)}`);
      }

      process.exitCode = 0;
    } catch (error: any) {
      OutputFormatter.error(`Module pack failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

