/**
 * Module Validate Command — check README and .rulesync/rules from module repo root.
 * AC-4.1, AC-4.2, AC-4.3.
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { discoverModuleRelevantFiles } from '../../lib/discovery';
import * as fs from 'fs-extra';
import * as path from 'path';

export interface ModuleValidateOptions {
  yes?: boolean;
}

// @intent Validate module package: README and .rulesync/rules per component (AC-4.x)
export class ModuleValidateCommand extends CommandBase {
  private readonly moduleNameOrPath: string;
  private readonly validateOptions: ModuleValidateOptions;

  constructor(options: GlobalOptions, moduleNameOrPath: string, validateOptions: ModuleValidateOptions = {}) {
    super(options);
    this.moduleNameOrPath = moduleNameOrPath;
    this.validateOptions = validateOptions;
  }

  getCommandName(): string {
    return 'module validate';
  }

  getTransactionId(): string {
    return `module-validate-${this.getModuleName()}-${Date.now()}`;
  }

  private getModuleName(): string {
    return path.basename(this.moduleNameOrPath);
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const moduleName = this.getModuleName();

    if (!moduleName.startsWith('tm-')) {
      OutputFormatter.error(`Module name must start with "tm-". Got: "${moduleName}".`);
      process.exitCode = 1;
      return;
    }

    const projectRoot = this.options.projectRoot
      ? path.resolve(this.options.projectRoot)
      : path.resolve(process.cwd());

    if (!this.options.quiet) {
      Logger.info(`Validating module: ${moduleName}`);
    }

    try {
      const discovery = await discoverModuleRelevantFiles(projectRoot, moduleName);

      if (discovery.modules.length === 0) {
        OutputFormatter.error(`Module "${moduleName}" not found in any component under this module repo.`);
        process.exitCode = 1;
        return;
      }

      const errors: string[] = [];

      // AC-4.1: README exists and is complete (minimal: exists and non-empty at module repo root)
      const readmePath = path.join(projectRoot, 'README.md');
      if (!(await fs.pathExists(readmePath))) {
        errors.push('README.md missing at module repo root.');
      } else {
        const content = await fs.readFile(readmePath, 'utf8').catch(() => '');
        if (content.trim().length === 0) {
          errors.push('README.md is empty.');
        }
      }

      // AC-4.2: .rulesync/rules/{component}-{module}.md for each component with the module
      for (const mod of discovery.modules) {
        const componentKey = path.basename(mod.parentComponentPath);
        const rulesFile = path.join(projectRoot, '.rulesync', 'rules', `${componentKey}-${moduleName}.md`);
        if (!(await fs.pathExists(rulesFile))) {
          errors.push(`Missing .rulesync/rules/${componentKey}-${moduleName}.md`);
          continue;
        }
        const content = await fs.readFile(rulesFile, 'utf8').catch(() => '');
        if (content.trim().length === 0) {
          errors.push(`.rulesync/rules/${componentKey}-${moduleName}.md is empty.`);
        }
      }

      if (errors.length > 0) {
        if (this.options.json) {
          OutputFormatter.success('Validation failed', { valid: false, errors });
        } else {
          OutputFormatter.error('Validation failed:');
          errors.forEach((e) => Logger.error(`  - ${e}`));
        }
        process.exitCode = 1;
        return;
      }

      if (this.options.json) {
        OutputFormatter.success('Validation passed', { valid: true });
      } else if (!this.options.quiet) {
        OutputFormatter.success(`Module "${moduleName}" validation passed.`);
      }
      process.exitCode = 0;
    } catch (error: any) {
      OutputFormatter.error(`Module validate failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

