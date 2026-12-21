import { AiSyncCommand, AiSyncCommandOptions } from '../ai/sync';
import { GlobalOptions } from '../../lib/types';

export class RulesyncGenerateCommand extends AiSyncCommand {
  constructor(options: GlobalOptions, commandOptions: AiSyncCommandOptions = {}) {
    super(options, commandOptions);
  }

  getCommandName(): string {
    return 'rulesync generate';
  }
}

