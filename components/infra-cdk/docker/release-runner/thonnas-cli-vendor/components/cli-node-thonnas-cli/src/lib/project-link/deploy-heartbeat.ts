/**
 * Deploy heartbeat (FEAT-003 Phase 5b, US-52, US-53, AC-47.4). After a SUCCESSFUL production `thonnas release` or `thonnas infra apply`
 * the CLI tells the marketplace which packages the project holds, so a recurring subscription (`subscription_install`,
 * `subscription_deploy`) that is no longer in a production deploy ends at the close of its paid period, and one that is listed again
 * continues.
 *
 * Sent only when ALL hold: the environment is production (`prod` is production), the command is not a rollback or a dry run, the deploy
 * succeeded (the caller calls this after the provider work), and the project holds a recurring install record. Then:
 *
 *   - the manifest is every package in `.thonnas/installed-packages.json` as {packageId: name, version}; a partial release sends the
 *     same full manifest. An empty manifest is never sent (the server refuses it with 400 empty_manifest), and more packages than the
 *     server's cap (500) is one warning and no call (the server would answer 413);
 *   - no link or not logged in: one warning, the deploy stands;
 *   - the marketplace cannot be reached or answers an error: a warning, never an error. The deploy's exit code stays its own;
 *   - one summary line names each package that will end, with its date. `--json` prints the result object, `--quiet` keeps warnings only.
 *
 * Editing or deleting the local records is the accepted residual risk: a recurring package deleted by hand when it was the only recurring
 * record leaves no record to trigger a heartbeat (the CLI has no remove command).
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import { AuthTokenResolver } from '../auth-token-resolver';
import { InstallationTracker } from '../installation-tracker';
import { Logger } from '../logger';
import { isProductionEnv } from './deploy-gate';
import { HeartbeatOutcome, HeartbeatPackage, HeartbeatPackageResult, sendHeartbeat } from './heartbeat-client';
import { findLinkedProject } from './ensure-linked';
import { requestProjectLink } from './project-link-client';
import { normalizeRegistryUrl } from './project-link-store';
import { LINK_GUIDANCE } from './require-linked-project';

/** The most packages one heartbeat may carry (the server's default cap). */
export const MAX_HEARTBEAT_PACKAGES = 500;

export type DeployHeartbeatSkipReason =
  | 'not_production'
  | 'rollback'
  | 'dry_run'
  | 'no_recurring_records'
  | 'not_linked'
  | 'not_authenticated'
  | 'empty_manifest'
  | 'too_many_packages'
  | 'rejected'
  | 'marketplace_unavailable'
  | 'failed';

export interface EndingSubscription {
  packageId: string;
  endsAt: string;
}

export type DeployHeartbeatResult =
  | { sent: false; reason: DeployHeartbeatSkipReason; warning?: string }
  | {
      sent: true;
      env: string;
      packages: number;
      /** Recurring packages the project still holds, so they continue. */
      continuing: number;
      ending: EndingSubscription[];
      reactivated: string[];
      failed: string[];
      /** The marketplace recorded the call but acted on nothing (another environment). */
      ignored: boolean;
    };

export interface DeployHeartbeatOptions {
  /** The environment as typed (`prod` is production). */
  env: string;
  /** The release hook; a rollback sends nothing. */
  hook?: string;
  dryRun?: boolean;
  json?: boolean;
  quiet?: boolean;
  /** Project root the command resolved: install records and link are read from here, never from the working directory. */
  root: string;
  maxPackages?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  resolveToken?: () => Promise<string | null>;
  out?: { info(message: string): void; warn(message: string): void; json?(payload: unknown): void };
}

const WARNING_REASONS: readonly DeployHeartbeatSkipReason[] = [
  'not_linked',
  'not_authenticated',
  'empty_manifest',
  'too_many_packages',
  'rejected',
  'marketplace_unavailable',
  'failed',
];

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const day = (iso: string): string => iso.slice(0, 10);

export class DeployHeartbeat {
  private readonly out: NonNullable<DeployHeartbeatOptions['out']>;

  constructor(private readonly options: DeployHeartbeatOptions) {
    this.out = options.out ?? {
      info: (m) => Logger.info(m),
      // --quiet keeps only warnings: Logger.warn and Logger.important are both silent once --quiet lowers the log level, so write to stderr
      // directly (a CI run must still learn that the heartbeat was not sent). Under --json the warning travels in the result object instead.
      warn: (m) => {
        if (!options.quiet) Logger.warn(m);
        else if (!options.json) process.stderr.write(`WARN: ${m}
`);
      },
      json: (payload) => {
        process.stdout.write(`${JSON.stringify(payload)}\n`);
      },
    };
  }

  /**
   * Never throws: the deploy has already succeeded and its exit code is its own.
   */
  // @intent Send the manifest after a successful production deploy when a recurring record exists; every problem is a warning
  async send(): Promise<DeployHeartbeatResult> {
    let result: DeployHeartbeatResult;
    try {
      result = await this.run();
    } catch (error) {
      result = this.skip('failed', `The deploy heartbeat could not be sent (${error instanceof Error ? error.message : String(error)}). The deploy stands.`);
    }
    if (this.options.json && (result.sent || WARNING_REASONS.includes(result.reason))) {
      this.out.json?.({ heartbeat: result });
    }
    return result;
  }

  private skip(reason: DeployHeartbeatSkipReason, warning?: string): DeployHeartbeatResult {
    if (warning) this.out.warn(warning);
    return { sent: false, reason, ...(warning ? { warning } : {}) };
  }

  private async run(): Promise<DeployHeartbeatResult> {
    const { env, hook, dryRun, root } = this.options;
    if (!isProductionEnv(env)) return { sent: false, reason: 'not_production' };
    if (hook === 'rollback') return { sent: false, reason: 'rollback' };
    if (dryRun) return { sent: false, reason: 'dry_run' };

    const tracker = new InstallationTracker(root);
    const recurring = await tracker.recurringRecords();
    if (recurring.length === 0) return { sent: false, reason: 'no_recurring_records' };
    const names = recurring.map((r) => r.name);

    // the marketplace the recurring packages came from is the one told
    const registryUrl = normalizeRegistryUrl(recurring[0].record.registry);
    const resolve = this.options.resolveToken ?? (() => AuthTokenResolver.resolveToken());
    const token = await resolve();
    if (!token) {
      return this.skip(
        'not_authenticated',
        `The deploy heartbeat was not sent: not logged in to the marketplace, so unused subscriptions (${names.join(', ')}) will not end. ${AuthTokenResolver.getAuthRequiredMessage()}`,
      );
    }

    // @intent The project is found by name: from the cache, or asked for now (a fresh checkout such as a CI run has no cache)
    const link = await findLinkedProject({ root, registryUrl, token, request: (req) => requestProjectLink({ ...req, fetchImpl: this.options.fetchImpl }) });
    if (!link) {
      return this.skip(
        'not_linked',
        `This project has recurring subscription packages (${names.join(', ')}) but its marketplace project could not be found, so the deploy heartbeat was not sent and unused subscriptions will not end. ${LINK_GUIDANCE}`,
      );
    }

    const installed = await tracker.getAllInstalled();
    const packages: HeartbeatPackage[] = Object.values(installed)
      .map((p) => ({ packageId: p.name, version: p.version }))
      .sort((a, b) => a.packageId.localeCompare(b.packageId));
    if (packages.length === 0) {
      return this.skip('empty_manifest', 'The deploy heartbeat was not sent: the project manifest lists no packages, and an empty list would end every subscription.');
    }
    const cap = this.options.maxPackages ?? MAX_HEARTBEAT_PACKAGES;
    if (packages.length > cap) {
      return this.skip(
        'too_many_packages',
        `The deploy heartbeat was not sent: this project holds ${packages.length} packages and the marketplace accepts at most ${cap} per heartbeat.`,
      );
    }

    const outcome = await sendHeartbeat({
      registryUrl,
      projectId: link.projectId,
      token,
      env: 'production',
      packages,
      fetchImpl: this.options.fetchImpl,
      timeoutMs: this.options.timeoutMs,
    });
    return this.finish(outcome, packages.length, recurring.length);
  }

  // @intent Map the marketplace answer to the summary line and warnings
  private finish(outcome: HeartbeatOutcome, count: number, recurringCount: number): DeployHeartbeatResult {
    switch (outcome.kind) {
      case 'not_authenticated':
        return this.skip('not_authenticated', `The deploy heartbeat was not sent: the marketplace did not accept the login (missing or expired). ${AuthTokenResolver.getAuthRequiredMessage()}`);
      case 'project_not_found':
        return this.skip('rejected', `The deploy heartbeat was not sent: the marketplace does not know this project. ${LINK_GUIDANCE}`);
      case 'invalid_manifest':
        return this.skip('rejected', `The deploy heartbeat was refused by the marketplace (${outcome.code}${outcome.message ? `: ${outcome.message}` : ''}). The deploy stands.`);
      case 'too_many_packages':
        return this.skip('too_many_packages', `The deploy heartbeat was refused: ${count} packages is more than the marketplace accepts per heartbeat.`);
      case 'unavailable':
        return this.skip('marketplace_unavailable', `The deploy heartbeat was NOT sent: the marketplace could not be reached or failed (${outcome.reason}). The deploy stands; the next production deploy sends it again.`);
      case 'ignored':
        return { sent: true, env: outcome.env, packages: count, continuing: recurringCount, ending: [], reactivated: [], failed: [], ignored: true };
      case 'recorded':
        return this.summarize(outcome.env, outcome.results, count, recurringCount);
    }
  }

  private summarize(env: string, results: HeartbeatPackageResult[], count: number, recurringCount: number): DeployHeartbeatResult {
    const ending: EndingSubscription[] = results
      .filter((r) => r.action === 'ending' && r.endsAt)
      .map((r) => ({ packageId: r.packageId, endsAt: r.endsAt as string }));
    const reactivated = results.filter((r) => r.action === 'reactivated').map((r) => r.packageId);
    const failed = results.filter((r) => r.action === 'failed').map((r) => r.packageId);

    // Only what changed is named: the local record count says nothing about what the marketplace did, so no "N continue" claim.
    const parts: string[] = [];
    if (ending.length > 0) {
      const dates = [...new Set(ending.map((e) => day(e.endsAt)))].sort();
      const when = dates.length === 1 ? `on ${dates[0]}` : `at the close of their paid periods (the first on ${dates[0]})`;
      parts.push(`${plural(ending.length, 'ends', 'end')} ${when} because ${ending.length === 1 ? 'it is' : 'they are'} not in this deploy`);
    }
    if (reactivated.length > 0) parts.push(`${reactivated.length} continued`);
    this.out.info(`Heartbeat sent for ${plural(count, 'package', 'packages')}${parts.length > 0 ? `: ${parts.join(', ')}` : ''}.`);
    for (const e of ending) this.out.info(`  ${e.packageId} ends ${day(e.endsAt)}. Install it again before then to keep it.`);
    for (const id of failed) this.out.warn(`The marketplace could not update the subscription of ${id}; the next production deploy tries again.`);

    return { sent: true, env, packages: count, continuing: recurringCount, ending, reactivated, failed, ignored: false };
  }
}

