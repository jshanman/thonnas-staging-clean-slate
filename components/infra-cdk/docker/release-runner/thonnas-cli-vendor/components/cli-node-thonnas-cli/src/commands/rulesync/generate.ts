import { AiSyncCommand, AiSyncCommandOptions } from '../ai/sync';
import { GlobalOptions } from '../../lib/types';

export class RulesyncGenerateCommand extends AiSyncCommand {
  constructor(options: GlobalOptions, commandOptions: AiSyncCommandOptions = {}) {
    // @intent The advanced compatibility command stays project-only: it never touches the machine-wide files
    super(options, { ...commandOptions, noGlobal: true });
  }

  getCommandName(): string {
    return 'rulesync generate';
  }
}

