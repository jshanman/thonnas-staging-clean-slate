/**
 * `thonnas deployment report` and `thonnas deployment status` (FEAT-010 phase 2, US-1, US-4). `report` records a production deployment
 * from a CI step (the same reporter a release uses) and replays the outbox; it exits 0 for every marketplace problem so a pipeline never
 * fails because of the marketplace. `status` lists the local deployment ledger.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { Command } from 'commander';
import * as path from 'path';
import { Logger } from '../../lib/logger';
import { DeploymentLedger } from '../../lib/project-link/deployment-ledger';
import { replayDeploymentOutbox } from '../../lib/project-link/deployment-replay';
import { DeploymentReporter } from '../../lib/project-link/deployment-reporter';
import { ProjectLinkStore } from '../../lib/project-link/project-link-store';

interface ReportOptions {
  env?: string;
  root?: string;
  restores?: string;
  json?: boolean;
  quiet?: boolean;
  dryRun?: boolean;
}

const resolveRoot = (root?: string): string => (root ? path.resolve(root) : ProjectLinkStore.getRoot());

// @intent Register `thonnas deployment report|status`
export function registerDeploymentCommand(parent: Command): void {
  const deployment = parent.command('deployment').description('Report production deployments to the marketplace and show the local ledger');

  deployment
    .command('report')
    .description('Record a production deployment (a CI step after a release that did not go through `thonnas release`)')
    .requiredOption('--env <env>', 'Environment that was deployed (only production is recorded)')
    .option('--root <dir>', 'Project root (default: the Thonnas project containing the current directory)')
    .option('--restores <deploymentId>', 'The earlier deployment this one restores')
    .addHelpText('after', '\nThe marketplace is never allowed to fail the step: every problem is a warning and the exit code stays 0.\nEnv: THONNAS_DEPLOY_REPORT_BUDGET_MS (total, default 7000), THONNAS_DEPLOY_REPORT_TIMEOUT_MS (per attempt, default 3000).')
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<ReportOptions>();
      const root = resolveRoot(opts.root);
      await new DeploymentReporter({
        env: opts.env as string,
        restores: opts.restores,
        dryRun: opts.dryRun,
        json: opts.json,
        quiet: opts.quiet,
        source: 'report',
        root,
      }).report();
      await replayDeploymentOutbox(root, { silent: opts.json || opts.quiet });
    });

  deployment
    .command('status')
    .description('Show the deployments this machine reported (the local ledger)')
    .option('--root <dir>', 'Project root')
    .option('--limit <n>', 'How many of the newest entries to show', '10')
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<ReportOptions & { limit?: string }>();
      const entries = new DeploymentLedger(resolveRoot(opts.root)).list('production');
      const limit = Math.max(1, Number(opts.limit) || 10);
      const shown = entries.slice(-limit);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ deployments: shown })}\n`);
        return;
      }
      if (shown.length === 0) {
        Logger.info('No production deployment has been reported from this machine.');
        return;
      }
      for (const e of shown.reverse()) {
        Logger.info(`${e.deployedAt}  ${e.deploymentId}  ${e.packages.length} package${e.packages.length === 1 ? '' : 's'}  ${e.source}${e.restoresDeploymentId ? ` (restores ${e.restoresDeploymentId.slice(0, 8)})` : ''}  ${e.posted ? 'sent' : 'waiting'}`);
      }
    });
}

