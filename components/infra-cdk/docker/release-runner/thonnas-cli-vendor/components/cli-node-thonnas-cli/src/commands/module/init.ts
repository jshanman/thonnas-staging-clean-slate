/**
 * Module Init Command — scaffold a new module directory in workspace mode.
 */

import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import * as fs from 'fs-extra';
import * as path from 'path';

// @intent Scaffold a new module directory with thonnas-package.json, components/ subfolder, and README
export class ModuleInitCommand extends CommandBase {
  private readonly moduleName: string;

  constructor(options: GlobalOptions, moduleName: string) {
    super(options);
    this.moduleName = moduleName;
  }

  getCommandName(): string {
    return 'module init';
  }

  getTransactionId(): string {
    return `module-init-${this.moduleName}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    this.validateModuleName(this.moduleName);

    const targetDir = path.resolve(process.cwd(), 'modules', this.moduleName);

    if (await fs.pathExists(targetDir)) {
      const msg = `Directory already exists: ${targetDir}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    if (!this.options.yes) {
      Logger.info(`Will create module "${this.moduleName}" at ${targetDir}`);
    }

    await fs.ensureDir(targetDir);
    await fs.ensureDir(path.join(targetDir, 'components'));

    const thonnasPackage = {
      name: `@thonnas/${this.moduleName}`,
      version: '0.0.1',
      thonnas: {
        package_type: 'module',
        installs_into_component_types: [] as string[],
      },
    };

    const readme = [
      `# ${this.moduleName}`,
      '',
      'Thonnas module.',
      '',
      '## Getting Started',
      '',
      'This module was scaffolded by `thonnas module init`.',
      '',
      '## Structure',
      '',
      '```',
      `${this.moduleName}/`,
      '  components/   # Per-component module code goes here',
      '  thonnas-package.json',
      '  README.md',
      '```',
      '',
    ].join('\n');

    await fs.writeJson(path.join(targetDir, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    await fs.writeFile(path.join(targetDir, 'README.md'), readme);

    if (this.options.json) {
      OutputFormatter.success('Module initialized', {
        name: this.moduleName,
        path: targetDir,
      });
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Module "${this.moduleName}" initialized at ${targetDir}`);
    }
  }

  /**
   * Validate module name: must start with tm- prefix, lowercase, hyphens allowed.
   */
  private validateModuleName(name: string): void {
    if (!name || name.trim().length === 0) {
      throw new Error('Module name is required.');
    }
    if (!name.startsWith('tm-')) {
      throw new Error(
        `Module name must start with "tm-" prefix. Got: "${name}". ` +
        `Example: tm-${name}`
      );
    }
    if (/\s/.test(name)) {
      throw new Error(`Module name must not contain spaces: "${name}"`);
    }
    if (name !== name.toLowerCase()) {
      throw new Error(`Module name must be lowercase: "${name}"`);
    }
    if (!/^tm-[a-z][a-z0-9-]*$/.test(name)) {
      throw new Error(
        `Module name must be "tm-" followed by lowercase letters, digits, and hyphens: "${name}"`
      );
    }
  }
}

