import { Command } from 'commander';
import { GlobalOptions } from '../../lib/types';

export interface RegisterReleaseCommandsDeps {
  getGlobalOpts: () => GlobalOptions;
  handleCommandError: (error: unknown, message: string) => void;
}

// @intent Nest history under release; put --env on each leaf
export const RELEASE_DEPLOY_SLUG_FLAG = '--deploy-slug [slug]';
export const RELEASE_DEPLOY_SLUG_HELP =
  'Deploy slug of the deployment to act on (same project and env, own services and receipts). Overrides THONNAS_DEPLOY_SLUG; omit value to use env only.';

export function registerReleaseCommands(program: Command, deps: RegisterReleaseCommandsDeps): Command {
  const release = program
    .command('release')
    .description(
      'Roll artifacts onto existing stacks (after thonnas infra apply). Subcommand `history` lists SSM receipts. --component and --target-component are optional filters. Does not infer the package from cwd.',
    )
    .addHelpText(
      'after',
      '\nDefault (no subcommand): roll artifacts. Example: thonnas release --env staging [--target-component <app>]\nSubcommand: thonnas release history --env staging — list SSM receipts (AC-4.8).\nApply creates or updates stacks. Release pushes a new image or static artifact onto an existing binding.\nProduction: when the project has paid-on-deploy packages (recorded at install), `thonnas release --env production` first asks the marketplace to authorize the deploy and stops with exit code 3 and a payment link until it is paid. Rollbacks and --dry-run are not checked.\nHeartbeat: after a SUCCESSFUL production release (never a rollback, --dry-run or a failed release), when the project holds a recurring (subscription) install record, the CLI sends every installed package (name and version, never an empty list; more than 500 is a warning) to the marketplace so unused subscriptions end. An unreachable marketplace is a warning and the exit code is not changed. --json adds the result, --quiet keeps warnings only.\n--component is the infra provider (same as thonnas infra). --target-component is the app package. Omit both to run every provider release over the full aggregator.\nThere is no environment named "release"; pre-prod is --env staging.\nDeploy slug: --deploy-slug <slug> (or THONNAS_DEPLOY_SLUG) releases the slugged deployment that `thonnas infra apply --deploy-slug <slug>` created, not the unslugged one of the env. An empty slug means no slug. `release history` and `rollback` take the same flag; a release id of one slug cannot be rolled back under another.\n',
    );

  release
    .command('history')
    .description('List persisted release receipts from SSM (AC-4.8). Not db-migrate history.')
    .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
    .option('--component <key>', 'Run history only for the specified provider component key')
    .option(RELEASE_DEPLOY_SLUG_FLAG, RELEASE_DEPLOY_SLUG_HELP)
    .addHelpText(
      'after',
      '\nReads SSM `/thonnas/{project}/{env}/releases/*`; with a deploy slug, only the receipts of that deployment (`.../releases/{slug}/*`). generated/ is cache only.\n',
    )
    .action(async (historyOptions) => {
      try {
        const { HistoryCommand } = await import('./history');
        const cmd = new HistoryCommand({
          ...deps.getGlobalOpts(),
          env: historyOptions.env,
          component: historyOptions.component,
          deploySlug: historyOptions.deploySlug,
        });
        await cmd.execute();
      } catch (error: unknown) {
        deps.handleCommandError(error, 'History command failed');
      }
    });

  release
    .command('run', { isDefault: true, hidden: true })
    .description('Roll artifacts onto existing stacks')
    .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
    .option('--component <key>', 'Run release only for the specified provider component key')
    .option('--target-component <keys>', 'Comma-separated app component keys to release')
    .option('--lib <key>', 'Target lib key')
    .option('--module <key>', 'Target module key')
    .option('--image-tag <tag>', 'Artifact / ECR image tag')
    .option(RELEASE_DEPLOY_SLUG_FLAG, RELEASE_DEPLOY_SLUG_HELP)
    .action(async (releaseOptions) => {
      try {
        const { ReleaseCommand } = await import('./release');
        // @intent --dry-run is a GLOBAL program-level option (declared once on the top-level
        // `program` in thonnas.ts, consumed by several unrelated commands already) -- read it
        // from getGlobalOpts(), never redeclare it locally here. A local `.option('--dry-run', ...)`
        // on this subcommand would shadow/conflict with the global one and silently never receive
        // the parsed value (confirmed: the global declaration wins, this subcommand's `options`
        // object never sees it).
        const globalOpts = deps.getGlobalOpts();
        const cmd = new ReleaseCommand({
          ...globalOpts,
          env: releaseOptions.env,
          component: releaseOptions.component,
          targetComponent: releaseOptions.targetComponent,
          lib: releaseOptions.lib,
          module: releaseOptions.module,
          imageTag: releaseOptions.imageTag,
          deploySlug: releaseOptions.deploySlug,
          dryRun: globalOpts.dryRun === true,
        });
        await cmd.execute();
      } catch (error: unknown) {
        deps.handleCommandError(error, 'Release command failed');
      }
    });

  return release;
}

// @intent Top-level `thonnas rollback`: same target filters and deploy slug as release, run with the rollback hook
export function registerRollbackCommand(program: Command, deps: RegisterReleaseCommandsDeps): Command {
  return program
    .command('rollback')
    .description(
      'Undo a persisted release run. --release-id is required. --component and --target-component are optional filters (same as thonnas release).',
    )
    .requiredOption('--env <env>', 'Target environment (development, beta, staging, production)')
    .option('--release-id <id>', 'Persisted run receipt to undo (from thonnas release history)')
    .option('--component <key>', 'Run rollback only for the specified provider component key')
    .option('--target-component <keys>', 'Comma-separated app component keys to roll back')
    .option('--lib <key>', 'Target lib key')
    .option('--module <key>', 'Target module key')
    .option('--image-tag <tag>', 'Unused for static rollback; kept for flag parity with release')
    .option(
      RELEASE_DEPLOY_SLUG_FLAG,
      'Deploy slug of the deployment to roll back; must be the slug the release ran with. Overrides THONNAS_DEPLOY_SLUG; omit value to use env only.',
    )
    .addHelpText(
      'after',
      '\n--release-id is required. List ids with `thonnas release history --env`. Rollback writes a new receipt; it does not rewind history.\nSame filters as thonnas release. There is no environment named "release".\n',
    )
    .action(async (rollbackOptions) => {
      try {
        const { ReleaseCommand } = await import('./release');
        const globalOpts = deps.getGlobalOpts();
        const cmd = new ReleaseCommand({
          ...globalOpts,
          env: rollbackOptions.env,
          component: rollbackOptions.component,
          targetComponent: rollbackOptions.targetComponent,
          lib: rollbackOptions.lib,
          module: rollbackOptions.module,
          imageTag: rollbackOptions.imageTag,
          releaseId: rollbackOptions.releaseId,
          deploySlug: rollbackOptions.deploySlug,
          hook: 'rollback',
        });
        await cmd.execute();
      } catch (error: unknown) {
        deps.handleCommandError(error, 'Rollback command failed');
      }
    });
}

