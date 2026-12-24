/**
 * Component Validate Command — preflight contamination scan for module wiring hygiene.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { ModeGuard } from '../../lib/mode-guard';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { PackageParser } from '../../lib/package-parser';
import { resolveEffectiveWiringPaths } from '../../lib/resolve-effective-wiring-paths';
import {
  formatContaminationError,
  scanModuleContamination,
} from '../../lib/scan-module-contamination';

export interface ComponentValidateOptions {
  strict?: boolean;
}

// @intent Preflight scan for tm-* references outside effective wiring paths
export class ComponentValidateCommand extends CommandBase {
  private readonly componentPath: string;
  private readonly validateOptions: ComponentValidateOptions;

  constructor(
    options: GlobalOptions,
    componentPath: string,
    validateOptions: ComponentValidateOptions = {},
  ) {
    super(options);
    this.componentPath = componentPath;
    this.validateOptions = validateOptions;
  }

  getCommandName(): string {
    return 'component validate';
  }

  getTransactionId(): string {
    return `component-validate-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const modeGuard = new ModeGuard();
    await modeGuard.requireWorkspaceMode(this.getCommandName());

    const workspaceRoot = path.resolve(process.cwd());
    const sourcePath = path.resolve(workspaceRoot, this.componentPath);
    const thonnasPackagePath = path.join(sourcePath, 'thonnas-package.json');

    if (!(await fs.pathExists(sourcePath))) {
      const msg = `Component path does not exist: ${sourcePath}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }
    if (!(await fs.pathExists(thonnasPackagePath))) {
      const msg = `Component path does not contain thonnas-package.json: ${sourcePath}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    const compPkg = await PackageParser.parseThonnasPackage(thonnasPackagePath, { strict: false });
    const wiringResolution = await resolveEffectiveWiringPaths(sourcePath, compPkg.thonnas ?? {});
    const hits = await scanModuleContamination({
      componentRoot: sourcePath,
      modulePath: compPkg.thonnas?.module_path,
      wiringResolution,
      requireCleanWiring: this.validateOptions.strict === true,
    });

    if (this.options.json) {
      if (hits.length === 0) {
        console.log(
          JSON.stringify({
            ok: true,
            component: sourcePath,
            wiring_paths: wiringResolution.wiringPaths,
            strict: this.validateOptions.strict === true,
          }),
        );
      } else {
        console.error(
          JSON.stringify({
            ok: false,
            component: sourcePath,
            hits,
            wiring_paths: wiringResolution.wiringPaths,
            strict: this.validateOptions.strict === true,
          }),
        );
        throw new Error(formatContaminationError(hits));
      }
      return;
    }

    if (hits.length === 0) {
      if (!this.options.quiet) {
        Logger.success(
          `Component wiring validation passed (${wiringResolution.wiringPaths.length} wiring path(s))`,
        );
        if (this.options.verbose) {
          for (const wiringPath of wiringResolution.wiringPaths) {
            Logger.verbose(`  wiring: ${wiringPath}`);
          }
        }
      }
      return;
    }

    const message = formatContaminationError(hits);
    OutputFormatter.error(message);
    throw new Error(message);
  }
}

