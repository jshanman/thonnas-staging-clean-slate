/**
 * Deployment reporter (FEAT-010 phase 2, US-1, US-3, US-4). After a SUCCESSFUL production `thonnas release` (or on `thonnas deployment
 * report` in a CI step) the CLI records a deployment with the marketplace: a random deploymentId, the manifest of every installed package,
 * the time, and the SHA-256 hash of the project's beacon secret. It runs next to the deploy heartbeat, which stays for the subscription
 * diff.
 *
 * Reported only when ALL hold: the environment is production, the run is not a dry run, the project holds a monetized (premium) package or
 * this machine already reported a deployment for the environment (so a project that dropped its last premium package supersedes the old
 * manifest), the project is linked and a package manifest fits the marketplace cap.
 *
 *   - the deployment is written to the local ledger first, so a rollback never needs the marketplace (AC-3.1);
 *   - the post has a hard time limit and a small bounded retry inside one shared time budget (AC-4.1); a failed post is kept in the outbox
 *     and sent by a later command (AC-4.3); never an error, the release exit code is its own (AC-4.2);
 *   - a rollback posts a NEW deployment that restores the earlier manifest (`restoresDeploymentId`), found in the ledger by `--release-id`;
 *     with no ledger it warns and posts nothing;
 *   - a production deployment with an empty manifest is posted (the server accepts it and it supersedes the previous one);
 *   - the beacon secret never appears in output, logs or results.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { randomUUID } from 'crypto';
import { AuthTokenResolver } from '../auth-token-resolver';
import { InstallationTracker } from '../installation-tracker';
import { Logger } from '../logger';
import { PackageSourceConfigManager } from '../package-source-config';
import { BeaconSecretStore } from './beacon-secret-store';
import { Deadline } from './deadline';
import { DeploymentBody, DeploymentOutcome, DeploymentPackage, postDeployment } from './deployment-client';
import { DeploymentLedger, LedgerEntry, LedgerSource } from './deployment-ledger';
import { DeploymentOutbox } from './deployment-outbox';
import { isProductionEnv } from './deploy-gate';
import { findLinkedProject } from './ensure-linked';
import { requestProjectLink } from './project-link-client';
import { normalizeRegistryUrl } from './project-link-store';
import { LINK_GUIDANCE } from './require-linked-project';

/** The most packages one deployment may carry (the server's default cap). */
export const MAX_DEPLOYMENT_PACKAGES = 500;

export type DeploymentReportSkipReason =
  | 'not_production'
  | 'dry_run'
  | 'nothing_to_report'
  | 'not_linked'
  | 'too_many_packages'
  | 'no_earlier_deployment'
  | 'already_current'
  | 'failed';

export type DeploymentReportResult =
  | { reported: false; reason: DeploymentReportSkipReason; warning?: string }
  | {
      reported: true;
      deploymentId: string;
      env: string;
      packages: number;
      restoresDeploymentId?: string;
      /** `current` or `superseded` when the marketplace answered, `queued` when the post is kept for later, `ignored` for another environment. */
      status: 'current' | 'superseded' | 'queued' | 'ignored';
      replayed: number;
      /** FEAT-010 phase 3: what the beacon needs (the project, the marketplace address and the manifest that was posted or queued). */
      projectId: string;
      registryUrl: string;
      deployedAt: string;
      manifest: { packageId: string; version: string }[];
    };

export interface DeploymentReporterOptions {
  /** The environment as typed (`prod` is production). */
  env: string;
  hook?: string;
  /** Rollback only: the release the rollback goes back to. */
  releaseId?: string;
  imageTag?: string;
  gitTag?: string;
  dryRun?: boolean;
  json?: boolean;
  quiet?: boolean;
  source?: LedgerSource;
  /** `deployment report --restores`: the deployment the manifest restores. */
  restores?: string;
  /** Project root the command resolved: install records, link and local state are read from here, never from the working directory. */
  root: string;
  maxPackages?: number;
  deadline?: Deadline;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  resolveToken?: () => Promise<string | null>;
  /** The configured marketplace, used when no installed package names one. */
  defaultRegistryUrl?: () => string;
  now?: () => Date;
  newId?: () => string;
  out?: { info(message: string): void; warn(message: string): void; json?(payload: unknown): void };
}

const WARNING_REASONS: readonly DeploymentReportSkipReason[] = ['not_linked', 'too_many_packages', 'no_earlier_deployment', 'failed'];

export class DeploymentReporter {
  private readonly out: NonNullable<DeploymentReporterOptions['out']>;

  constructor(private readonly options: DeploymentReporterOptions) {
    this.out = options.out ?? {
      info: (m) => Logger.info(m),
      // --quiet keeps only warnings (see DeployHeartbeat): write to stderr directly, and under --json the warning travels in the result.
      warn: (m) => {
        if (!options.quiet) Logger.warn(m);
        else if (!options.json) process.stderr.write(`WARN: ${m}\n`);
      },
      json: (payload) => {
        process.stdout.write(`${JSON.stringify(payload)}\n`);
      },
    };
  }

  /**
   * Never throws: the release has already succeeded and its exit code is its own.
   */
  // @intent Record the deployment after a successful production release; every problem is a warning
  async report(): Promise<DeploymentReportResult> {
    let result: DeploymentReportResult;
    try {
      result = await this.run();
    } catch (error) {
      result = this.skip('failed', `The deployment could not be reported (${error instanceof Error ? error.message : String(error)}). The release stands.`);
    }
    if (this.options.json && (result.reported || WARNING_REASONS.includes(result.reason))) this.out.json?.({ deployment: result });
    return result;
  }

  private skip(reason: DeploymentReportSkipReason, warning?: string): DeploymentReportResult {
    if (warning) this.out.warn(warning);
    return { reported: false, reason, ...(warning ? { warning } : {}) };
  }

  private async run(): Promise<DeploymentReportResult> {
    const { env, hook, dryRun, root } = this.options;
    if (!isProductionEnv(env)) return { reported: false, reason: 'not_production' };
    if (dryRun) return { reported: false, reason: 'dry_run' };

    const now = this.options.now ?? (() => new Date());
    const tracker = new InstallationTracker(root);
    const ledger = new DeploymentLedger(root);
    const installed = await tracker.getAllInstalled();
    const premium = (await tracker.monetizedRecords()).length > 0;
    if (!premium && !ledger.latest('production')) return { reported: false, reason: 'nothing_to_report' };

    // everything that can fail on odd configuration is computed before the deployment is written anywhere
    const registryUrl = normalizeRegistryUrl(await this.registryUrl(tracker));
    const resolve = this.options.resolveToken ?? (() => AuthTokenResolver.resolveToken());

    // @intent The project is found by name: from the cache, or asked for now (a fresh checkout such as a CI run has no cache)
    const link = await findLinkedProject({
      root,
      registryUrl,
      resolveToken: resolve,
      request: (req) => requestProjectLink({ ...req, fetchImpl: this.options.fetchImpl }),
    });
    if (!link) {
      return this.skip(
        'not_linked',
        `This project holds premium packages but its marketplace project could not be found, so the deployment was not reported and the packages cannot be credited. ${LINK_GUIDANCE}`,
      );
    }

    // what is deployed: the installed manifest, or for a rollback the manifest of the deployment restored
    let packages: DeploymentPackage[];
    let restoresDeploymentId = this.options.restores;
    let source: LedgerSource = this.options.source ?? 'release';
    if (hook === 'rollback') {
      const restored = this.restoredEntry(ledger);
      if (!restored) {
        return this.skip(
          'no_earlier_deployment',
          'The rollback was not reported: no earlier deployment is known on this machine (the deployment ledger is local), so the marketplace still counts the newer deployment.',
        );
      }
      if (restored === 'current') return { reported: false, reason: 'already_current' };
      if (this.options.releaseId && !ledger.findForRelease('production', this.options.releaseId)) {
        // the release receipt ids belong to the infra provider, so the ledger can only match one it was told about (an image or git tag)
        this.out.info(
          `Rollback ${this.options.releaseId} is not in the local deployment ledger; reported as a return to the previous deployment (${restored.deploymentId.slice(0, 8)}). If you went back further, run \`thonnas deployment report --env production --restores <deploymentId>\` (see \`thonnas deployment status\`).`,
        );
      }
      packages = restored.packages;
      restoresDeploymentId = restored.deploymentId;
      source = 'rollback';
    } else if (restoresDeploymentId) {
      // `deployment report --restores <id>`: the manifest of that earlier deployment, from the local ledger
      const wanted = restoresDeploymentId;
      const matches = ledger.list('production').filter((e) => e.deploymentId === wanted || e.deploymentId.startsWith(wanted));
      const restored = matches.find((e) => e.deploymentId === wanted) ?? (matches.length === 1 ? matches[0] : undefined);
      if (!restored) return this.skip('no_earlier_deployment', `The deployment was not reported: ${restoresDeploymentId} is not in the local deployment ledger (see \`thonnas deployment status\`).`);
      restoresDeploymentId = restored.deploymentId;
      packages = restored.packages;
    } else {
      packages = Object.values(installed)
        .map((p) => ({ packageId: p.name, version: p.version }))
        .sort((a, b) => a.packageId.localeCompare(b.packageId));
    }
    const cap = this.options.maxPackages ?? MAX_DEPLOYMENT_PACKAGES;
    if (packages.length > cap) {
      return this.skip('too_many_packages', `The deployment was not reported: it holds ${packages.length} packages and the marketplace accepts at most ${cap}.`);
    }

    const deploymentId = (this.options.newId ?? randomUUID)();
    const deployedAt = now().toISOString();
    const secrets = new BeaconSecretStore(root, now);
    const body: DeploymentBody = {
      deploymentId,
      env: 'production',
      deployedAt,
      packages,
      ...(restoresDeploymentId ? { restoresDeploymentId } : {}),
      secretHash: secrets.hashFor(link.projectId, 'production'),
    };
    const entry: LedgerEntry = {
      deploymentId,
      env: 'production',
      deployedAt,
      packages,
      source,
      ...(this.options.releaseId ? { releaseId: this.options.releaseId } : {}),
      // `latest` is the default tag and says nothing about the release; a rollback entry is not found by the tag of the release it undid
      ...(this.options.imageTag && this.options.imageTag !== 'latest' && source !== 'rollback' ? { imageTag: this.options.imageTag } : {}),
      ...(this.options.gitTag ? { gitTag: this.options.gitTag } : {}),
      ...(restoresDeploymentId ? { restoresDeploymentId } : {}),
      posted: false,
    };
    ledger.append(entry);

    const outbox = new DeploymentOutbox(root, now);
    const deadline = this.options.deadline ?? new Deadline();
    const token = await resolve();
    if (!token) {
      outbox.enqueue({ deploymentId, projectId: link.projectId, registryUrl, body });
      this.out.warn(`The deployment was NOT sent: not logged in to the marketplace. It is kept and sent by the next command after you log in. ${AuthTokenResolver.getAuthRequiredMessage()}`);
      return this.queued(body, link.projectId, registryUrl, 0);
    }

    // the new deployment goes first so a long outbox can never use up the budget (the server orders by deployedAt, not by arrival)
    const outcome = await postDeployment({ registryUrl, projectId: link.projectId, token, body, deadline, fetchImpl: this.options.fetchImpl, sleepImpl: this.options.sleepImpl });
    let replayed = 0;
    if (outcome.kind === 'recorded' || outcome.kind === 'ignored') {
      const replay = await outbox.replay({ token, deadline, fetchImpl: this.options.fetchImpl, sleepImpl: this.options.sleepImpl });
      this.reportReplay(replay.sent, replay.dropped);
      replayed = replay.sent;
    }
    return this.finish(outcome, { ledger, outbox, projectId: link.projectId, registryUrl, body, replayed });
  }

  // @intent The registry the premium packages came from is the marketplace told; a project without monetized records uses the logged-in registry
  private async registryUrl(tracker: InstallationTracker): Promise<string> {
    const records = await tracker.monetizedRecords();
    if (records.length > 0) return records[0].record.registry;
    return (this.options.defaultRegistryUrl ?? (() => PackageSourceConfigManager.getInstance().getRegistryUrl()))();
  }

  // @intent The ledger entry a rollback restores: by --release-id, else the deployment before the latest; 'current' when it is the latest itself
  private restoredEntry(ledger: DeploymentLedger): LedgerEntry | 'current' | undefined {
    const latest = ledger.latest('production');
    if (!latest) return undefined;
    // after a rollback the deployment that is really running is the one it restored, and the next step back starts from there
    const restoredByLatest = latest.source === 'rollback' && latest.restoresDeploymentId ? ledger.list('production').find((e) => e.deploymentId === latest.restoresDeploymentId) : undefined;
    const effective = restoredByLatest ?? latest;
    const named = this.options.releaseId ? ledger.findForRelease('production', this.options.releaseId) : undefined;
    if (named) return named.deploymentId === effective.deploymentId || named.deploymentId === latest.deploymentId ? 'current' : named;
    return ledger.previousOf('production', effective.deploymentId);
  }

  private reported(body: DeploymentBody, projectId: string, registryUrl: string, status: 'current' | 'superseded' | 'queued' | 'ignored', replayed: number): DeploymentReportResult {
    return {
      reported: true,
      deploymentId: body.deploymentId,
      env: 'production',
      packages: body.packages.length,
      ...(body.restoresDeploymentId ? { restoresDeploymentId: body.restoresDeploymentId } : {}),
      status,
      replayed,
      projectId,
      registryUrl,
      deployedAt: body.deployedAt,
      manifest: body.packages.map((p) => ({ packageId: p.packageId, version: p.version })),
    };
  }

  private queued(body: DeploymentBody, projectId: string, registryUrl: string, replayed: number): DeploymentReportResult {
    return this.reported(body, projectId, registryUrl, 'queued', replayed);
  }

  private reportReplay(sent: number, dropped: number): void {
    if (sent > 0) this.out.info(`Sent ${sent} earlier deployment${sent === 1 ? '' : 's'} that had been waiting.`);
    if (dropped > 0) this.out.warn(`${dropped} earlier deployment${dropped === 1 ? ' was' : 's were'} refused by the marketplace and dropped.`);
  }

  // @intent Map the marketplace answer to ledger state, outbox and the summary line
  private finish(
    outcome: DeploymentOutcome,
    ctx: { ledger: DeploymentLedger; outbox: DeploymentOutbox; projectId: string; registryUrl: string; body: DeploymentBody; replayed: number },
  ): DeploymentReportResult {
    const { body } = ctx;
    const count = body.packages.length;
    const keep = (why: string): DeploymentReportResult => {
      ctx.outbox.enqueue({ deploymentId: body.deploymentId, projectId: ctx.projectId, registryUrl: ctx.registryUrl, body });
      this.out.warn(`The deployment was NOT sent: ${why}. The release stands; it is kept and sent by the next command.`);
      return this.queued(body, ctx.projectId, ctx.registryUrl, ctx.replayed);
    };
    switch (outcome.kind) {
      case 'recorded': {
        ctx.ledger.markPosted(body.deploymentId);
        this.out.info(`Deployment ${body.deploymentId.slice(0, 8)} recorded for ${count} package${count === 1 ? '' : 's'}${body.restoresDeploymentId ? ' (restores an earlier deployment)' : ''}.`);
        return this.reported(body, ctx.projectId, ctx.registryUrl, outcome.status, ctx.replayed);
      }
      case 'ignored':
        ctx.ledger.markPosted(body.deploymentId);
        return this.reported(body, ctx.projectId, ctx.registryUrl, 'ignored', ctx.replayed);
      case 'unavailable':
        return keep(`the marketplace could not be reached or failed (${outcome.reason})`);
      case 'not_authenticated':
        return keep('the marketplace did not accept the login (missing or expired)');
      case 'project_not_found':
        return this.skip('failed', `The deployment was not reported: the marketplace does not know this project. ${LINK_GUIDANCE}`);
      case 'conflict':
        return this.skip('failed', 'The deployment was not reported: its id belongs to another project.');
      case 'rejected':
        return this.skip('failed', `The deployment was refused by the marketplace (${outcome.code}${outcome.message ? `: ${outcome.message}` : ''}). The release stands.`);
    }
  }
}

