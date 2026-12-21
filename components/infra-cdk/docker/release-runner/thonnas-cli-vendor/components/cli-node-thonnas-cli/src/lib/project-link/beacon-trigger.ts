/**
 * @usecase Project@1.0.0
 * @action report_deployment
 *
 * FEAT-010 phase 3 (AC-10.2, AC-10.3, AC-10.4): after a production release or rollback has been reported, tell the ONE beacon of this project's
 * production environment which deployment is live now (the provider's `beaconTrigger`: it stores the deployment id and manifest and runs the
 * beacon once, so the lease is renewed straight away). The beacon itself is created earlier, by `thonnas infra apply` (`beaconProvision`).
 *
 *   - It never throws: the release has already succeeded and its exit code is its own. A failure is one warning.
 *   - It only runs for a production release or rollback that is not a dry run and only when a deployment was reported or queued (the beacon
 *     needs that deployment's id and manifest).
 *   - The beacon secret travels only in the environment variable THONNAS_BEACON_SECRET of the provider process: never in an argument, a
 *     log line, a result or a file other than the 0600 secret store.
 *   - A project whose provider does not declare the beacon still releases (lease-by-release fallback) with one warning.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { Logger } from '../logger';
import { BeaconSecretStore } from './beacon-secret-store';
import { isProductionEnv } from './deploy-gate';
import type { DeploymentReportResult } from './deployment-reporter';
import { deploymentsDir, writeStateFile } from './deployment-files';

import { BEACON_SECRET_ENV, BeaconProviderStatus } from './beacon-provisioner';

export type BeaconTriggerSkipReason = 'not_production' | 'dry_run' | 'not_reported' | 'not_applicable' | 'no_infra' | 'missing' | 'failed';

export type BeaconTriggerResult = { triggered: true; deploymentId: string } | { triggered: false; reason: BeaconTriggerSkipReason; warning?: string };

export interface BeaconTriggerOptions {
  /** The environment as typed (`prod` is production). */
  env: string;
  hook?: string;
  dryRun?: boolean;
  json?: boolean;
  quiet?: boolean;
  root: string;
  /** The result of the deployment reporter for this same release. */
  report: DeploymentReportResult;
  /** Which provider can do it; injected because provider discovery belongs to the infra command base. */
  resolveProvider: () => Promise<BeaconProviderStatus>;
  /** Runs `beaconTrigger` on the chosen provider with the given arguments and extra child environment. */
  runTrigger: (args: string[], extraEnv: Record<string, string>) => Promise<void>;
  secrets?: BeaconSecretStore;
  out?: { warn: (message: string) => void; info: (message: string) => void };
}

export class BeaconTrigger {
  private readonly out: NonNullable<BeaconTriggerOptions['out']>;

  constructor(private readonly options: BeaconTriggerOptions) {
    // same rules as the deployment reporter: --quiet keeps only warnings (on stderr), --json prints nothing of its own (the warning travels in the result)
    this.out = options.out ?? {
      warn: (m) => {
        if (options.json) return;
        if (options.quiet) process.stderr.write(`WARN: ${m}\n`);
        else Logger.warn(m);
      },
      info: (m) => {
        if (!options.json && !options.quiet) Logger.info(m);
      },
    };
  }

  // @intent Tell the production beacon which deployment is live; every problem is a warning
  async trigger(): Promise<BeaconTriggerResult> {
    try {
      return await this.run();
    } catch (error) {
      return this.fail(`the beacon could not be updated (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  private fail(why: string): BeaconTriggerResult {
    const warning = `Deployment beacon not updated: ${why}. The release stands; until a later release updates it, this deployment earns only while releases renew its lease. If the beacon has not been created yet, run \`thonnas infra apply --env production\`.`;
    this.out.warn(warning);
    return { triggered: false, reason: 'failed', warning };
  }

  private async run(): Promise<BeaconTriggerResult> {
    const { options } = this;
    if (!isProductionEnv(options.env)) return { triggered: false, reason: 'not_production' };
    if (options.dryRun) return { triggered: false, reason: 'dry_run' };
    const report = options.report;
    if (!report.reported || report.status === 'ignored') return { triggered: false, reason: 'not_reported' };

    const status = await options.resolveProvider();
    if (status === 'not_applicable') return { triggered: false, reason: 'not_applicable' };
    if (status === 'no_infra') return { triggered: false, reason: 'no_infra' };
    if (status === 'missing') {
      const warning =
        'No installed infra provider declares the deployment beacon (thonnas.infra_provider beaconProvision, beaconTrigger, beaconDeprovision). The release stands; this deployment earns only while releases renew its lease.';
      this.out.warn(warning);
      return { triggered: false, reason: 'missing', warning };
    }

    const secret = (options.secrets ?? new BeaconSecretStore(options.root)).getOrCreate(report.projectId, 'production');
    const manifestFile = path.join(deploymentsDir(options.root), 'beacon-manifest.json');
    writeStateFile(manifestFile, { deployedAt: report.deployedAt, packages: report.manifest }, 0o600);

    const args = [
      '--env',
      'production',
      '--project-root',
      options.root,
      '--project-id',
      report.projectId,
      '--deployment-id',
      report.deploymentId,
      '--registry-url',
      report.registryUrl,
      '--manifest-file',
      manifestFile,
    ];
    await options.runTrigger(args, { [BEACON_SECRET_ENV]: secret });
    // the manifest only had to reach the provider; it is not kept
    try {
      fs.removeSync(manifestFile);
    } catch {
      /* a leftover manifest file is harmless and ignored by git */
    }
    this.out.info(`Deployment beacon told about deployment ${report.deploymentId.slice(0, 8)}.`);
    return { triggered: true, deploymentId: report.deploymentId };
  }
}

