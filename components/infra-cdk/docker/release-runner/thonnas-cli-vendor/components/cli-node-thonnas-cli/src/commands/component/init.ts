/**
 * Component Init Command — scaffold a new component directory in workspace mode.
 */

import { CommandBase } from '../../lib/command-base';
import { ConfigManager } from '../../lib/config-manager';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import * as fs from 'fs-extra';
import * as path from 'path';

// @intent Scaffold a new component directory with thonnas-package.json, package.json, and README
export class ComponentInitCommand extends CommandBase {
  private readonly componentName: string;

  constructor(options: GlobalOptions, componentName: string) {
    super(options);
    this.componentName = componentName;
  }

  getCommandName(): string {
    return 'component init';
  }

  getTransactionId(): string {
    return `component-init-${this.componentName}-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    this.validateName(this.componentName);

    const componentsDir = (await ConfigManager.getPreference('componentsDir')) || './components';
    const targetDir = path.resolve(process.cwd(), componentsDir, this.componentName);

    if (await fs.pathExists(targetDir)) {
      const msg = `Directory already exists: ${targetDir}`;
      OutputFormatter.error(msg);
      throw new Error(msg);
    }

    if (!this.options.yes) {
      Logger.info(`Will create component "${this.componentName}" at ${targetDir}`);
    }

    const componentType = this.inferComponentType(this.componentName);

    await fs.ensureDir(targetDir);

    const thonnasPackage = {
      name: `@thonnas/${this.componentName}`,
      version: '0.0.1',
      thonnas: {
        package_type: 'component',
        component_type: componentType,
      },
    };

    const packageJson = {
      name: this.componentName,
      version: '0.0.1',
      description: `Thonnas component: ${this.componentName}`,
      private: true,
    };

    const readme = [
      `# ${this.componentName}`,
      '',
      `Thonnas component (type: ${componentType}).`,
      '',
      '## Getting Started',
      '',
      'This component was scaffolded by `thonnas component init`.',
      '',
    ].join('\n');

    await fs.writeJson(path.join(targetDir, 'thonnas-package.json'), thonnasPackage, { spaces: 2 });
    await fs.writeJson(path.join(targetDir, 'package.json'), packageJson, { spaces: 2 });
    await fs.writeFile(path.join(targetDir, 'README.md'), readme);

    if (this.options.json) {
      OutputFormatter.success('Component initialized', {
        name: this.componentName,
        path: targetDir,
        componentType,
      });
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Component "${this.componentName}" initialized at ${targetDir}`);
    }
  }

  /**
   * Validate component name format: lowercase, hyphens allowed, no spaces, no tm- prefix.
   */
  private validateName(name: string): void {
    if (!name || name.trim().length === 0) {
      throw new Error('Component name is required.');
    }
    if (/\s/.test(name)) {
      throw new Error(`Component name must not contain spaces: "${name}"`);
    }
    if (name !== name.toLowerCase()) {
      throw new Error(`Component name must be lowercase: "${name}"`);
    }
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      throw new Error(`Component name must start with a letter and contain only lowercase letters, digits, and hyphens: "${name}"`);
    }
    if (name.startsWith('tm-')) {
      throw new Error(`Component name must not start with "tm-" (that prefix is reserved for modules): "${name}"`);
    }
  }

  /**
   * Infer component_type from the name prefix (e.g. api-*, web-*, mobile-*).
   */
  private inferComponentType(name: string): string {
    const prefixMap: Record<string, string> = {
      api: 'api',
      web: 'web',
      mobile: 'mobile',
      dbt: 'dbt',
      cache: 'cache',
      queue: 'queue',
    };

    const prefix = name.split('-')[0];
    return prefixMap[prefix] || 'custom';
  }
}

