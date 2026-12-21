/**
 * Doctor Command
 * 
 * Validates the development environment by checking requirements
 * defined in component/module thonnas-package.json files.
 */

import { Command } from 'commander';
import { DoctorCoordinator, DoctorCoordinatorOptions } from '../../doctor';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { registerDoctorAiCommand } from './doctor-ai-command';

/** Default concurrency limit for parallel checks */
const DEFAULT_CONCURRENT = 4;

export interface DoctorCommandOptions {
  /** Keywords to exclude from checks */
  exclude?: string[];
  /** Specific components to check */
  components?: string[];
  /** Specific modules to check (component/module format) */
  modules?: string[];
  /** Attempt automatic fixes */
  fix?: boolean;
  /** Allow interactive prompts (default: true, use --no-interactive to disable) */
  interactive?: boolean;
  /** Max concurrent checks */
  concurrent?: number;
}

/**
 * Register the doctor command on a Commander program
 */
export function registerDoctorCommand(program: Command): void {
  const doctorCmd = program
    .command('doctor')
    .description(
      'Validate host git and environment against component/module doctor requirements',
    )
    .option(
      '--exclude <keywords...>',
      'Exclude checks for components with these keywords (e.g., --exclude mobile)',
    )
    .option(
      '--components <names...>',
      'Only check specific components (e.g., --components api-nest web-angular)',
    )
    .option(
      '--modules <names...>',
      'Only check specific modules (e.g., --modules api-nest/tm-auth)',
    )
    .option('--fix', 'Attempt to automatically fix issues')
    .option(
      '--no-interactive',
      'Skip confirmation prompts when running with --fix',
    )
    .option(
      '--concurrent <n>',
      `Max parallel checks (default: ${DEFAULT_CONCURRENT})`,
      String(DEFAULT_CONCURRENT),
    )
    .action(async (options: DoctorCommandOptions) => {
      try {
        const globalOpts = program.opts<GlobalOptions>();
        
        // Interactive is true by default, false if --no-interactive or -y/--yes is used
        const isInteractive = options.interactive !== false && !globalOpts.yes;

        const coordinatorOptions: DoctorCoordinatorOptions = {
          rootPath: process.cwd(),
          exclude: options.exclude || [],
          components: options.components,
          modules: options.modules,
          fix: options.fix || false,
          interactive: isInteractive,
          verbose: globalOpts.verbose || false,
          concurrent: parseInt(String(options.concurrent), 10) || DEFAULT_CONCURRENT,
          json: globalOpts.json,
        };

        const coordinator = new DoctorCoordinator(coordinatorOptions);
        const result = await coordinator.run();

        // Exit with non-zero code if any checks failed
        if (result.summary.status === 'fail') {
          process.exit(1);
        }
      } catch (error: any) {
        OutputFormatter.error('Doctor command failed', error);
        process.exit(error.exitCode || 1);
      }
    })
    .addHelpText(
      'after',
      `
Examples:
  # Run all environment checks
  $ thonnas doctor

  # Exclude mobile-related checks
  $ thonnas doctor --exclude mobile

  # Check only specific components
  $ thonnas doctor --components api-nest infra-docker

  # Check only specific modules
  $ thonnas doctor --modules api-nest/tm-auth api-nest/tm-user

  # Attempt automatic fixes (with prompts)
  $ thonnas doctor --fix

  # Attempt automatic fixes without prompts (CI mode)
  $ thonnas doctor --fix --no-interactive

  # Output as JSON (for CI/CD)
  $ thonnas doctor --json

  # Check AI provider prerequisites (read-only)
  $ thonnas doctor ai
  $ thonnas doctor ai --provider ai-provider-cursor
  $ thonnas doctor ai --json

  # Increase parallel checks for faster execution
  $ thonnas doctor --concurrent 8

Always checks host Git (>=2.0.0). Additional checks come from component/module
thonnas-package.json files:
  - Root "engines" field (npm-compatible): { "node": ">=18.0.0" }
  - Extended "thonnas.doctor.engines": Platform-specific requirements
  - "thonnas.doctor.services": Custom check commands
  - "thonnas.doctor.env": Environment variable requirements
`,
    );

  registerDoctorAiCommand(doctorCmd, program);
}

