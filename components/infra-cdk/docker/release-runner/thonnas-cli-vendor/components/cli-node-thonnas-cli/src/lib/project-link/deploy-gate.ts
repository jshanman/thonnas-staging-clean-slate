/**
 * Production deploy gate (FEAT-003 Phase 4b, US-49, US-50). `thonnas release` and `thonnas infra apply` for `--env production` call
 * `authorize()` before any provider work.
 *
 * When the marketplace is asked is decided by the project's own install records, not by the link: a package the marketplace declared
 * paid-on-deploy is recorded at install (`.thonnas/installed-packages.json`). No such record means no network call at all, so a private
 * marketplace that sells nothing just works. With a record the CLI re-reads it against the linked marketplace, asks for the deploy
 * authorization and then:
 *
 *   - allow: goes on (one line, the licensed packages and the token expiry);
 *   - payment pending: prints the packages, the locked prices, the total and the payment link and stops with exit code 3
 *     (`PAYMENT_PENDING_EXIT_CODE`): pay, then run the deploy again;
 *   - payment confirming (a saved-card charge): waits and asks again (about 60 s), then goes on or stops with exit code 3;
 *   - over budget: asks once when interactive and asks again with the confirmation, otherwise refuses; `--yes` never approves it;
 *   - purchases unavailable, not logged in, not linked: refuses with the reason (exit 1);
 *   - marketplace unreachable or failing: warns that the deploy was not checked and goes on (user decision, 2026-11-07).
 *
 * Exempt: any environment other than production (`prod` is production), a rollback, a dry run. Editing or deleting the local records
 * is the accepted residual risk (design Section 16); the server decides from its own install records whenever it is asked.
 *
 * @usecase Project@1.0.0
 * @action authorize_deploy
 */

import inquirer from 'inquirer';
import { AuthTokenResolver } from '../auth-token-resolver';
import { ThonnasError } from '../errors';
import { InstallationTracker, type MonetizedRecord } from '../installation-tracker';
import { Logger } from '../logger';
import { DeployAuthorizationOutcome, DeployPlan, requestDeployAuthorization } from './deploy-authorization-client';
import { formatMinor } from './format-money';
import { autoChargeTimings, isInteractiveTerminal } from './gate-timings';
import { isProductionEnv } from './production-env';
import { normalizeRegistryUrl, ProjectLink } from './project-link-store';
import { fetchMonetizationType, OverBudgetDetails } from './purchase-plan-client';
import { PAYMENT_PENDING_EXIT_CODE } from './registry-refusal';
import { ensureLinkedProject, type EnsureLinkedProjectOptions } from './ensure-linked';
import { LINK_GUIDANCE } from './require-linked-project';
import { ProjectLinkError } from './project-link-client';

export type DeployGateErrorKind =
  | 'not_linked'
  | 'not_authenticated'
  | 'payment_pending'
  | 'over_budget'
  | 'purchases_unavailable'
  | 'owner_email_required'
  | 'project_not_found'
  | 'subscription_required'
  | 'plan_unavailable';

// @intent One error type so release and infra apply map every blocked production deploy to a message and an exit code
export class DeployGateError extends ThonnasError {
  constructor(
    public readonly kind: DeployGateErrorKind,
    message: string,
    exitCode: number = 1,
    public readonly jsonPayload?: Record<string, unknown>,
  ) {
    super(message, exitCode);
  }
}

export type DeployGateSkipReason = 'not_production' | 'rollback' | 'dry_run' | 'no_monetized_records' | 'marketplace_unavailable';

export type DeployGateResult =
  | { checked: false; reason: DeployGateSkipReason }
  | { checked: true; token?: string; licensed: string[] };

export interface DeployGateOptions {
  /** The environment as typed (`prod` is production). */
  env: string;
  /** The release hook; a rollback is exempt. */
  hook?: string;
  dryRun?: boolean;
  json?: boolean;
  quiet?: boolean;
  /** Project root the command resolved: the install records and the link are read from here, never from the working directory. */
  root: string;
  /** How a project with no link is linked by name; the marketplace call, replaced in tests. */
  linkRequest?: EnsureLinkedProjectOptions['request'];
  interactive?: boolean;
  autoChargeWaitMs?: number;
  autoChargePollMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  resolveToken?: () => Promise<string | null>;
  /** Ask a person to approve going past the budget; defaults to a terminal prompt. */
  confirmOverBudget?: (message: string) => Promise<boolean>;
  out?: { info(message: string): void; warn(message: string): void };
  /** FEAT-005 AC-9.10: called once when the marketplace refuses a gated-off path, so the CLI re-reads its gates; never throws. */
  onFeatureRefused?: () => Promise<void>;
}

const DEFAULT_WAIT_MS = 60_000;
const DEFAULT_POLL_MS = 1_000;
const RECORD_CHECKS_AT_ONCE = 10;

export { isProductionEnv };

/** What to call the records of a deploy in a message: revenue-share packages are not paid on deploy, they need the owner's Thonnas plan. */
function recordsWording(records: MonetizedRecord[]): string {
  return records.every((r) => r.record.type === 'revenue_share') ? 'packages that require a Thonnas subscription' : 'paid-on-deploy packages';
}

/** Said when a production deploy needs a Thonnas account and there is no login: how to sign in, and how to get an account. The project link is not mentioned: the CLI makes it itself once signed in. */
function signInRequiredMessage(wording: string, names: string[], registryUrl: string): string {
  return (
    `This project has ${wording} (${names.join(', ')}), so a production deploy requires you to be signed in to a Thonnas account: ` +
    `the account's subscription is what is checked. Run \`thonnas login\` to sign in (or set the THONNAS_REGISTRY_AUTH_TOKEN environment variable). ` +
    `No account yet? Register at ${registryUrl}, then run \`thonnas login\`.`
  );
}

function overBudgetFigures(d: OverBudgetDetails): string {
  return (
    `budget ${formatMinor(d.budgetMinor, d.currency)}, already committed ${formatMinor(d.committedMinor, d.currency)}, ` +
    `remaining ${formatMinor(d.remainingMinor, d.currency)}, requested ${formatMinor(d.requestedMinor, d.currency)}`
  );
}

export class DeployGate {
  private readonly out: NonNullable<DeployGateOptions['out']>;

  constructor(private readonly options: DeployGateOptions) {
    this.out = options.out ?? { info: (m) => Logger.info(m), warn: (m) => Logger.warn(m) };
  }

  /**
   * Returns when the deploy may go on; throws a `DeployGateError` to stop it. Never calls the marketplace for an environment other than
   * production, for a rollback, for a dry run, or when the project has no paid-on-deploy record.
   */
  // @intent Decide whether the marketplace must be asked, ask it, and turn its answer into proceed or a blocking error
  async authorize(): Promise<DeployGateResult> {
    if (!isProductionEnv(this.options.env)) return { checked: false, reason: 'not_production' };
    if (this.options.hook === 'rollback') return { checked: false, reason: 'rollback' };

    const records = await new InstallationTracker(this.options.root).deployRecords();
    if (records.length === 0) return { checked: false, reason: 'no_monetized_records' };
    const names = records.map((r) => r.name);

    if (this.options.dryRun) {
      this.out.info(`[dry run] Production deploy: this project has ${names.length} ${records.every((r) => r.record.type === 'revenue_share') ? 'package(s) that require a Thonnas subscription' : 'paid-on-deploy package(s)'} (${names.join(', ')}). The marketplace would be asked to authorize the deploy first. Nothing was checked.`);
      return { checked: false, reason: 'dry_run' };
    }

    // the marketplace the packages came from is the one asked (a project's packages come from one)
    const registryUrl = normalizeRegistryUrl(records[0].record.registry);
    const other = records.find((r) => normalizeRegistryUrl(r.record.registry) !== registryUrl);
    if (other) {
      throw new DeployGateError('not_linked', `${other.name} was installed from ${other.record.registry}, but ${records[0].name} from ${records[0].record.registry}. A deploy is checked with one marketplace: reinstall them from the same one.`);
    }
    const token = await this.token();
    if (!token) {
      throw new DeployGateError('not_authenticated', signInRequiredMessage(recordsWording(records), names, registryUrl));
    }

    const link = await this.requireLink(names, recordsWording(records), registryUrl, token);
    await this.warnAboutRecords(records, registryUrl, token);
    return this.ask(link, registryUrl, token, false);
  }

  // @intent The project is found by its name now (the marketplace creates it the first time); only a refusal stops the deploy
  private async requireLink(names: string[], wording: string, registryUrl: string, token: string): Promise<ProjectLink> {
    try {
      return await ensureLinkedProject({ root: this.options.root, registryUrl, token, request: this.options.linkRequest });
    } catch (error) {
      if (error instanceof ProjectLinkError) {
        throw new DeployGateError('not_linked', `This project has ${wording} (${names.join(', ')}) but its marketplace project could not be found, so a production deploy cannot be checked. ${error.message}`);
      }
      throw error;
    }
  }

  private async token(): Promise<string | null> {
    const resolve = this.options.resolveToken ?? (() => AuthTokenResolver.resolveToken());
    return resolve();
  }

  // @intent Re-read each record against the marketplace: a changed declaration or an edited record is a warning; the marketplace is asked either way
  private async warnAboutRecords(
    records: MonetizedRecord[],
    registryUrl: string,
    token: string,
  ): Promise<void> {
    for (const r of records) {
      if (!r.intact) this.out.warn(`The install record of ${r.name} does not match its checksum: it was edited. The marketplace's own records decide what this deploy owes.`);
    }
    for (let i = 0; i < records.length; i += RECORD_CHECKS_AT_ONCE) {
      const batch = records.slice(i, i + RECORD_CHECKS_AT_ONCE);
      const live = await Promise.all(
        batch.map((r) => fetchMonetizationType({ registryUrl, packageName: r.name, version: r.version, token, fetchImpl: this.options.fetchImpl, timeoutMs: this.options.timeoutMs })),
      );
      batch.forEach((r, k) => {
        const now = live[k];
        if (now !== null && now !== r.record.type) {
          this.out.warn(`${r.name}@${r.version} was installed as ${r.record.type} but the marketplace now declares ${now}. The terms locked at install still apply.`);
        }
      });
    }
  }

  // @intent One authorization call, and the loop for the two answers that need another look: confirming and (once) over budget
  private async ask(link: ProjectLink, registryUrl: string, token: string, confirmOverBudget: boolean): Promise<DeployGateResult> {
    let approved = confirmOverBudget;
    let outcome = await this.call(link, registryUrl, token, approved);
    if (outcome.kind === 'over_budget') {
      if (!(await this.approveOverBudget(outcome))) {
        throw new DeployGateError('over_budget', `This production deploy would take the project over its budget (${overBudgetFigures(outcome)}). Nothing was ordered.`);
      }
      approved = true;
      outcome = await this.call(link, registryUrl, token, true);
    }
    // The wait asks again with exactly the approval the person gave (none unless they approved above).
    if (outcome.kind === 'payment_confirming') outcome = await this.waitWhileConfirming(link, registryUrl, token, outcome, approved);
    // A stale copy of the gates was refused by the marketplace: re-read them once, then show the refusal (AC-9.10)
    // @intent Re-read the gates after a server refusal
    if (outcome.kind === 'feature_unavailable') await this.options.onFeatureRefused?.().catch(() => undefined);
    return this.finish(outcome, registryUrl);
  }

  private call(link: ProjectLink, registryUrl: string, token: string, confirmOverBudget: boolean): Promise<DeployAuthorizationOutcome> {
    return requestDeployAuthorization({
      registryUrl,
      projectId: link.projectId,
      token,
      env: 'production',
      confirmOverBudget,
      fetchImpl: this.options.fetchImpl,
      timeoutMs: this.options.timeoutMs,
    });
  }

  private async approveOverBudget(over: Extract<DeployAuthorizationOutcome, { kind: 'over_budget' }>): Promise<boolean> {
    const message = `This production deploy would exceed the project budget (${overBudgetFigures(over)}). Approve this spend?`;
    const interactive = this.options.interactive ?? isInteractiveTerminal({ json: this.options.json, quiet: this.options.quiet });
    if (!interactive) {
      this.out.info(`${message} Run the deploy again from a terminal to approve it; --yes never approves spend.`);
      return false;
    }
    if (this.options.confirmOverBudget) return this.options.confirmOverBudget(message);
    const { ok } = await inquirer.prompt([{ type: 'confirm', name: 'ok', default: false, message }]);
    return ok === true;
  }

  // @intent A saved-card charge settles in seconds: ask again until it reads allowed, a person has to pay, or the time is up (AC-60.8)
  private async waitWhileConfirming(
    link: ProjectLink,
    registryUrl: string,
    token: string,
    first: Extract<DeployAuthorizationOutcome, { kind: 'payment_confirming' }>,
    approvedOverBudget: boolean,
  ): Promise<DeployAuthorizationOutcome> {
    const timings = autoChargeTimings();
    const budget = this.options.autoChargeWaitMs ?? timings.autoChargeWaitMs ?? DEFAULT_WAIT_MS;
    const step = this.options.autoChargePollMs ?? timings.autoChargePollMs ?? DEFAULT_POLL_MS;
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const a = first.plan.autoCharge;
    if (a?.status === 'charged') {
      this.out.info(`Charged automatically: ${formatMinor(first.plan.totalMinor, first.plan.currency)} to your saved card.${a.receiptUrl ? ` Receipt: ${a.receiptUrl}` : ''}`);
    } else {
      this.out.info('Your saved card is being charged automatically...');
    }
    let waited = 0;
    let delay = step;
    let last: DeployAuthorizationOutcome = first;
    while (waited < budget) {
      const wait = Math.min(delay, budget - waited);
      await sleep(wait);
      waited += wait;
      delay = Math.min(delay * 2, step * 5);
      last = await this.call(link, registryUrl, token, approvedOverBudget);
      if (last.kind !== 'payment_confirming' && last.kind !== 'unreachable' && last.kind !== 'checkout_unavailable') return last;
    }
    return last.kind === 'payment_confirming' ? last : first;
  }

  // @intent Map the final answer to proceed or a blocking error
  private finish(outcome: DeployAuthorizationOutcome, registryUrl: string): DeployGateResult {
    switch (outcome.kind) {
      case 'allow': {
        if (!outcome.gated) return { checked: true, licensed: outcome.licensed };
        const n = outcome.licensed.length;
        this.out.info(`Production deploy authorized${n > 0 ? ` (${n} paid-on-deploy package${n === 1 ? '' : 's'} licensed)` : ''}${outcome.expiresAt ? `; the authorization is valid until ${outcome.expiresAt}` : ''}.`);
        return { checked: true, token: outcome.token, licensed: outcome.licensed };
      }
      case 'payment_pending': {
        this.printPlan(outcome.plan);
        const total = formatMinor(outcome.plan.totalMinor, outcome.plan.currency);
        throw new DeployGateError(
          'payment_pending',
          this.options.json
            ? `Payment required for this production deploy (${total}). Pay at ${outcome.plan.checkoutUrl}, then deploy again.`
            : `Payment pending for this production deploy (${total}). Pay using the payment link above, then deploy again. Nothing was deployed.`,
          PAYMENT_PENDING_EXIT_CODE,
          this.payload(outcome.plan, 'payment_pending'),
        );
      }
      case 'payment_confirming': {
        this.printPlan(outcome.plan);
        this.out.info('The payment is being confirmed. Wait a moment, then deploy again. Nothing was deployed.');
        throw new DeployGateError(
          'payment_pending',
          `Payment for this production deploy (${formatMinor(outcome.plan.totalMinor, outcome.plan.currency)}) is being confirmed; deploy again shortly.`,
          PAYMENT_PENDING_EXIT_CODE,
          this.payload(outcome.plan, 'payment_confirming'),
        );
      }
      case 'over_budget':
        throw new DeployGateError('over_budget', `This production deploy is still over the project budget (${overBudgetFigures(outcome)}). Nothing was ordered.`);
      case 'feature_unavailable':
        throw outcome.error;
      case 'purchases_unavailable':
        throw new DeployGateError('purchases_unavailable', 'Purchases are not available on this marketplace right now, and this deploy includes paid-on-deploy packages. Nothing was deployed.');
      case 'subscription_required': {
        const base = outcome.message ?? 'This deploy includes packages that require a Thonnas subscription. Choose a plan, then deploy again.';
        const link = outcome.planTabUrl ? ` Subscription Plan page: ${outcome.planTabUrl}` : '';
        const ids = outcome.packageIds.length > 0 ? ` Packages: ${outcome.packageIds.join(', ')}.` : '';
        throw new DeployGateError(
          'subscription_required',
          `${base}${link}${ids} Nothing was deployed.`,
          1,
          { status: 'subscription_required', packageIds: outcome.packageIds, ...(outcome.planTabUrl ? { planTabUrl: outcome.planTabUrl } : {}) },
        );
      }
      case 'plan_unavailable':
        throw new DeployGateError(
          'plan_unavailable',
          `${outcome.message ?? 'Your Thonnas plan could not be checked right now. Try again shortly.'} This deploy includes packages that need a Thonnas plan, so it was not started. Nothing was deployed.`,
          1,
          { status: 'plan_unavailable', retryable: true },
        );
      case 'owner_email_required':
        throw new DeployGateError('owner_email_required', outcome.message ?? 'The account needs an email to create the payment customer. Sign in again with an account that has an email.');
      case 'not_authenticated':
        throw new DeployGateError('not_authenticated', `Not authenticated with the marketplace (login missing or expired). ${AuthTokenResolver.getAuthRequiredMessage()} No account yet? Register at ${registryUrl}.`);
      case 'project_not_found':
        throw new DeployGateError('project_not_found', `The marketplace does not know this project. ${LINK_GUIDANCE}`);
      case 'unreachable':
      case 'checkout_unavailable':
      case 'failed': {
        const why = outcome.kind === 'unreachable' ? `the marketplace could not be reached (${outcome.reason})` : outcome.kind === 'failed' ? `the marketplace answered with an error (${outcome.message})` : 'the payment provider is temporarily unavailable';
        this.out.warn(`This production deploy was NOT checked for paid-on-deploy packages: ${why}. Continuing.`);
        return { checked: false, reason: 'marketplace_unavailable' };
      }
    }
  }

  private payload(plan: DeployPlan, status: string): Record<string, unknown> {
    return {
      status,
      planId: plan.planId,
      totalMinor: plan.totalMinor,
      currency: plan.currency,
      lines: plan.lines,
      ...(plan.checkoutUrl ? { checkoutUrl: plan.checkoutUrl } : {}),
      ...(plan.supersededPlanId ? { supersededPlanId: plan.supersededPlanId } : {}),
      ...(plan.autoCharge ? { autoCharge: plan.autoCharge } : {}),
    };
  }

  // @intent The packages, their locked prices, the total and the single payment link
  private printPlan(plan: DeployPlan): void {
    if (plan.supersededPlanId) {
      this.out.info('The set of paid-on-deploy packages changed since the last payment link, so the earlier link no longer applies. This is the updated order:');
    }
    this.out.info('This production deploy includes packages that are paid at the first production deploy:');
    for (const l of plan.lines) this.out.info(`  ${l.packageId}  ${formatMinor(l.amountMinor, plan.currency)}`);
    this.out.info(`Total: ${formatMinor(plan.totalMinor, plan.currency)}`);
    const note = this.autoChargeNote(plan);
    if (note) this.out.info(note);
    if (plan.checkoutUrl) {
      this.out.info('Complete the payment here:');
      this.out.info(`  ${plan.checkoutUrl}`);
      this.out.info('Pay, then run the deploy again.');
    }
  }

  private autoChargeNote(plan: DeployPlan): string | null {
    const a = plan.autoCharge;
    if (!a) return null;
    switch (a.status) {
      case 'declined':
        return `Your saved card was declined${a.declineCode ? ` (${a.declineCode})` : ''}, so it was not charged automatically. Nothing was charged.`;
      case 'authentication_required':
        return 'Your bank asked for extra authentication, so your saved card was not charged automatically. Nothing was charged.';
      case 'failed':
        return 'The automatic charge did not go through. Nothing was charged.';
      case 'not_attempted':
        return a.reason === 'over_budget' || a.reason === 'over_cap' ? 'This purchase is over what is left of the project budget, so your saved card was not charged automatically.' : null;
      default:
        return null;
    }
  }
}

