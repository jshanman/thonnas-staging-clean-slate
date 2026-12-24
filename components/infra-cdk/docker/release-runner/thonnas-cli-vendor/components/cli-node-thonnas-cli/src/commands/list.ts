/**
 * List command - List all installed components and modules with versions (JSON)
 */

import { CommandBase } from '../lib/command-base';
import { Logger } from '../lib/logger';
import { setDidEmitJson } from '../lib/cli-output-options';
import { ComponentListCommand } from './component/list';
import { ModuleListCommand } from './module/list';
import { LibListCommand } from './lib/list';

/**
 * List Command - Outputs JSON of all installed components and modules with versions
 */
export class ListCommand extends CommandBase {
  getCommandName(): string {
    return 'list';
  }

  getTransactionId(): string {
    return 'none';
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
    });

    if (!this.options.quiet) Logger.info('Listing installed components, modules, and libs...\n');

    const componentListCmd = new ComponentListCommand(this.options);
    const moduleListCmd = new ModuleListCommand(this.options);
    const libListCmd = new LibListCommand(this.options);

    const [components, modules, libs] = await Promise.all([
      componentListCmd.getInstalledComponents(),
      moduleListCmd.getInstalledModules(),
      libListCmd.getInstalledLibs(),
    ]);

    const output = { components, modules, libs };
    setDidEmitJson();
    console.log(JSON.stringify(output, null, 2));
  }
}

