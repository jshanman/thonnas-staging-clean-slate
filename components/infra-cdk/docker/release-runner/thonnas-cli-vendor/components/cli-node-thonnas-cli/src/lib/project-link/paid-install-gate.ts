/**
 * Paid-install gate. `thonnas install` resolves the whole dependency graph first (a paid package's
 * dependencies come from the version metadata, never its tarball), then asks this gate to clear
 * the WHOLE set once, before any paid tarball is requested:
 *
 *   - every package is classified from the version-detail monetization: free, revenue-share,
 *     paid one-time (`one_time_install`), subscription (`subscription_install`, ordered at the chosen interval, on its own), unsupported model; the plan response then marks which
 *     paid ones are already licensed. Free, revenue-share and licensed packages are never charged;
 *   - one plan call orders all unlicensed paid packages (lines[], one total, one payment link);
 *   - licensed / not required: the install proceeds;
 *   - automatic charge (saved card, within the budget): the plan answers `charged` (or is charging); the CLI prints
 *     "Charged automatically" with the receipt link, polls the plan until it reads `paid` (about 60 s), plans again (now
 *     `licensed`) and the install continues in the same run. A decline, an authentication request or a failure prints
 *     the reason and the payment link like any pending order; an unknown result keeps waiting and never offers a link;
 *   - pending order: the list, the total and the single link are printed and the run stops with
 *     exit code 3 (`PAYMENT_PENDING_EXIT_CODE`): pay, then re-run (every run re-resolves, and a
 *     changed set prints the updated list and total before the new link);
 *   - over budget: asks once for the whole set when interactive and retries with
 *     `confirmOverBudget`; otherwise refuses and shows the figures. `--yes` never approves it;
 *   - purchases unavailable, unauthenticated, unreachable etc.: a clear message, exit code 1.
 *
 * `check` is the download guard: a paid package that was not cleared never reaches the registry.
 *
 * Exit codes: 0 success / dry run, 1 any refusal or failure, 2 usage (ModeError), 3 payment pending.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import inquirer from 'inquirer';
import { AuthTokenResolver } from '../auth-token-resolver';
import { ThonnasError } from '../errors';
import { Logger } from '../logger';
import { FeatureUnavailableError, isMonetizationFeature, type MonetizationFeature } from '../monetization-gates';
import { formatMinor } from './format-money';
import {
  AutoChargeInfo,
  DeclaredSubscriptionPrice,
  fetchMonetization,
  fetchPurchasePlanStatus,
  fetchVersionDependencies,
  MAX_PLAN_LINES,
  ONE_TIME_DEPLOY,
  ONE_TIME_INSTALL,
  OverBudgetDetails,
  PendingOrder,
  PlanLine,
  PurchasePlanOutcome,
  requestPurchasePlan,
  REVENUE_SHARE,
  SUBSCRIPTION_DEPLOY,
  SUBSCRIPTION_INSTALL,
  SubscriptionInterval,
  splitScopedName,
} from './purchase-plan-client';
import { normalizeRegistryUrl, ProjectLink } from './project-link-store';
import { ensureLinkedProject, type EnsureLinkedProjectOptions } from './ensure-linked';
import { ProjectLinkError } from './project-link-client';
import { ProjectLinkStore } from './project-link-store';
import { PAYMENT_PENDING_EXIT_CODE } from './registry-refusal';

export { PAYMENT_PENDING_EXIT_CODE };
export { formatMinor };

export type PaidInstallErrorKind =
  | 'not_linked'
  | 'not_authenticated'
  | 'payment_pending'
  | 'over_budget'
  | 'purchases_unavailable'
  | 'unreachable'
  | 'unsupported'
  | 'mixed_payment_types'
  | 'interval_unavailable'
  | 'metadata_unavailable'
  | 'unpaid_download'
  | 'failed';

// @intent One error type so the command maps every blocked paid install to a message and exit code
export class PaidInstallError extends ThonnasError {
  constructor(
    public readonly kind: PaidInstallErrorKind,
    message: string,
    exitCode: number = 1,
    /** Extra machine-readable fields merged into the `--json` error block. */
    public readonly jsonPayload?: Record<string, unknown>,
  ) {
    super(message, exitCode);
  }
}

export interface DryRunLine {
  packageId: string;
  kind: PackageKind;
  monetizationType: string | null;
}

// @intent Dry run reports the whole would-be order and stops before any paid package is downloaded
export class PaidInstallDryRunStop extends ThonnasError {
  constructor(
    public readonly packageIds: string[],
    public readonly lines: DryRunLine[] = [],
  ) {
    super(`[dry run] Stopped before downloading ${packageIds.join(', ')}`, 0);
  }

  /** The first package, kept for callers that report a single id. */
  get packageId(): string {
    return this.packageIds[0] ?? '';
  }
}

// `deploy` (phase 4): a paid-on-deploy package. It is installed free as an evaluation, never ordered or guarded here; the server serves it
// under an evaluation and charges at the first production deploy.
export type PackageKind = 'free' | 'revenue_share' | 'paid' | 'subscription' | 'deploy' | 'unsupported' | 'unknown';

/** A package that is ordered and guarded at download: a one-time purchase or a subscription. */
const isOrdered = (kind: PackageKind): boolean => kind === 'paid' || kind === 'subscription';

export interface ClassifiedPackage {
  name: string;
  version: string;
  packageId: string;
  kind: PackageKind;
  monetizationType: string | null;
  /** The recurring price, only for a `subscription_deploy` package whose listing declares one. */
  subscriptionPrice?: DeclaredSubscriptionPrice;
  /** FEAT-005: the marketplace says this package cannot be bought now (read from the version detail at classify time). */
  purchasable?: boolean;
  unavailableFeature?: string;
}

export interface PaidInstallGateOptions {
  registryUrl: string;
  /** How a project with no link is linked by name; the marketplace call, replaced in tests. */
  linkRequest?: EnsureLinkedProjectOptions['request'];
  /** Project root used to read the project link. */
  root?: string;
  /** Report what would be ordered; the plan endpoint is never called. */
  dryRun?: boolean;
  json?: boolean;
  /** Billing interval for subscription packages (`--interval`, default month). */
  interval?: SubscriptionInterval;
  /** `--yes` is accepted for symmetry but NEVER approves over-budget spend. */
  yes?: boolean;
  /** True when a person can be asked (TTY, not --json/--quiet/CI). */
  interactive: boolean;
  /** Asked once for the whole set; `packageIds` are the paid packages of the order. */
  confirmOverBudget?: (details: OverBudgetDetails, packageIds: string[]) => Promise<boolean>;
  out?: { info: (message: string) => void; warn: (message: string) => void };
  fetchImpl?: typeof fetch;
  resolveToken?: () => Promise<string | null>;
  timeoutMs?: number;
  /** How long to wait for an automatic charge to turn the plan paid (default 60 000 ms). */
  autoChargeWaitMs?: number;
  /** First poll delay; doubles up to 5 times this (default 1 000 ms). */
  autoChargePollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** FEAT-005: the gates the CLI holds; with none, no package is refused here and the server decides alone. */
  gates?: { isEnabled: (feature: MonetizationFeature) => boolean; recheck?: () => Promise<void> };
  /** FEAT-005: true when the project already has this package installed (holdings first, the server answers for it). */
  isHeld?: (packageName: string) => Promise<boolean>;
}

export const DEFAULT_AUTO_CHARGE_WAIT_MS = 60_000;
export const DEFAULT_AUTO_CHARGE_POLL_MS = 1_000;

async function promptOverBudget(details: OverBudgetDetails, packageIds: string[]): Promise<boolean> {
  const { ok } = await inquirer.prompt([
    {
      type: 'confirm',
      name: 'ok',
      default: false,
      message: `Ordering ${describeSet(packageIds)} would exceed the project budget (${overBudgetFigures(details)}). Approve this spend?`,
    },
  ]);
  return ok === true;
}

function describeSet(packageIds: string[]): string {
  return packageIds.length === 1 ? packageIds[0] : `${packageIds.length} paid packages (${packageIds.join(', ')})`;
}

function overBudgetFigures(d: OverBudgetDetails): string {
  return (
    `budget ${formatMinor(d.budgetMinor, d.currency)}, already committed ${formatMinor(d.committedMinor, d.currency)}, ` +
    `remaining ${formatMinor(d.remainingMinor, d.currency)}, requested ${formatMinor(d.requestedMinor, d.currency)}`
  );
}

function kindOf(type: string | null): PackageKind {
  if (type === null) return 'unknown';
  if (type === 'free') return 'free';
  if (type === REVENUE_SHARE) return 'revenue_share';
  if (type === ONE_TIME_INSTALL) return 'paid';
  if (type === SUBSCRIPTION_INSTALL) return 'subscription';
  if (type === ONE_TIME_DEPLOY || type === SUBSCRIPTION_DEPLOY) return 'deploy';
  return 'unsupported';
}

// @intent Which monetization feature gates a package type; `free`, unknown and unsupported types are never gated here
export function featureOfMonetizationType(type: string | null): MonetizationFeature | undefined {
  switch (type) {
    case ONE_TIME_INSTALL:
      return 'pay_on_install';
    case SUBSCRIPTION_INSTALL:
      return 'subscribe_on_install';
    case ONE_TIME_DEPLOY:
      return 'pay_on_deploy';
    case SUBSCRIPTION_DEPLOY:
      return 'subscribe_on_deploy';
    case REVENUE_SHARE:
      return 'revenue_share';
    default:
      return undefined;
  }
}

// @intent Say what a deploy-kind package costs and when: one-time, or the recurring price and interval of a deploy subscription
export function evaluationLabel(
  p: { monetizationType: string | null; subscriptionPrice?: DeclaredSubscriptionPrice },
  interval: SubscriptionInterval = 'month',
): string {
  if (p.monetizationType !== SUBSCRIPTION_DEPLOY) return 'evaluation, paid at the first production deploy';
  const sp = p.subscriptionPrice;
  if (!sp) return 'evaluation, paid at the first production deploy (subscription)';
  const chosen: SubscriptionInterval | null =
    interval === 'year' ? (sp.yearlyAmountMinorUnits !== undefined ? 'year' : sp.monthlyAmountMinorUnits !== undefined ? 'month' : null)
    : sp.monthlyAmountMinorUnits !== undefined ? 'month' : sp.yearlyAmountMinorUnits !== undefined ? 'year' : null;
  const amount = chosen === 'year' ? sp.yearlyAmountMinorUnits : chosen === 'month' ? sp.monthlyAmountMinorUnits : undefined;
  if (!chosen || amount === undefined) return 'evaluation, paid at the first production deploy (subscription)';
  return `evaluation, paid at the first production deploy (subscription, ${formatMinor(amount, sp.currency)} per ${chosen})`;
}

function notChargedLabel(p: { kind: PackageKind; monetizationType: string | null; subscriptionPrice?: DeclaredSubscriptionPrice }, licensed: boolean): string {
  if (licensed) return 'licensed, not charged';
  switch (p.kind) {
    case 'revenue_share':
      return 'included with Thonnas subscription, not charged';
    case 'deploy':
      return evaluationLabel(p);
    case 'unsupported':
      return `pricing model ${p.monetizationType} is not ordered by the CLI yet, not charged`;
    default:
      return 'free, not charged';
  }
}

export class PaidInstallGate {
  private readonly cleared = new Set<string>();
  private readonly classified = new Map<string, ClassifiedPackage>();
  private warnedUnknown = false;
  /** The automatic charge outcome of the last plan call, for the `--json` result. */
  autoCharge?: AutoChargeInfo;
  /** Paid-on-deploy packages of this install (evaluations), for the `--json` result. */
  readonly evaluations: string[] = [];
  private readonly out: NonNullable<PaidInstallGateOptions['out']>;

  constructor(private readonly options: PaidInstallGateOptions) {
    this.out = options.out ?? { info: (m) => Logger.info(m), warn: (m) => Logger.warn(m) };
  }

  private async token(): Promise<string | null> {
    const resolveToken = this.options.resolveToken ?? (() => AuthTokenResolver.resolveToken());
    return resolveToken();
  }

  // @intent Classify a package from its version-detail monetization before anything is downloaded
  async classify(packageName: string, version: string): Promise<ClassifiedPackage> {
    const packageId = `${packageName}@${version}`;
    const known = this.classified.get(packageId);
    if (known) return known;

    let type: string | null = 'free';
    let subscriptionPrice: DeclaredSubscriptionPrice | undefined;
    let availability: { purchasable?: boolean; unavailableFeature?: string } = {};
    if (splitScopedName(packageName)) {
      const declared = await fetchMonetization({
        registryUrl: this.options.registryUrl,
        packageName,
        version,
        token: (await this.token()) ?? undefined,
        fetchImpl: this.options.fetchImpl,
        timeoutMs: this.options.timeoutMs,
      });
      type = declared?.type ?? null;
      subscriptionPrice = declared?.subscriptionPrice;
      if (declared?.purchasable === false) availability = { purchasable: false, ...(declared.unavailableFeature ? { unavailableFeature: declared.unavailableFeature } : {}) };
      if (type === null && !this.warnedUnknown) {
        this.warnedUnknown = true;
        this.out.warn('Could not check whether any package needs payment (marketplace unreachable); continuing.');
      }
    }
    const result: ClassifiedPackage = { name: packageName, version, packageId, kind: kindOf(type), monetizationType: type, ...(subscriptionPrice ? { subscriptionPrice } : {}), ...availability };
    this.classified.set(packageId, result);
    return result;
  }

  /**
   * FEAT-005 AC-9.4, AC-15.3: refuse a package whose monetization feature is off, before any order or download. The feature is off when the
   * decision the CLI holds says so, or when the version detail says `purchasable: false` (read at this moment, so the freshest answer). A package the
   * project already has installed is never refused here (holdings first): the server answers for it.
   */
  // @intent Refuse a gated-off package before it is ordered or downloaded
  private async assertAllowed(pkg: ClassifiedPackage): Promise<void> {
    const mapped = featureOfMonetizationType(pkg.monetizationType);
    if (!mapped) return;
    const named = isMonetizationFeature(pkg.unavailableFeature) ? pkg.unavailableFeature : undefined;
    let off = pkg.purchasable === false || (this.options.gates ? !this.options.gates.isEnabled(mapped) : false);
    // a refusal that rests only on the stored copy is double-checked once with the marketplace before it is shown
    if (off && pkg.purchasable !== false && this.options.gates?.recheck) {
      await this.options.gates.recheck();
      off = !this.options.gates.isEnabled(mapped);
    }
    if (!off) return;
    if (this.options.isHeld && (await this.options.isHeld(pkg.name))) return;
    throw new FeatureUnavailableError(named ?? mapped, pkg.packageId);
  }

  // @intent The monetization the marketplace declared for a package this gate classified, for the install record (null when not monetized or unknown)
  monetizationOf(packageName: string, version: string): { type: string } | null {
    const known = this.classified.get(`${packageName}@${version}`);
    // Recorded: deploy-kind packages (one_time_deploy, subscription_deploy), subscribe-on-install (ordered at install, kept for the heartbeat)
    // and revenue-share (never charged, but a production deploy needs the owner's Thonnas plan, so the deploy gate must know it is there)
    return known && (known.kind === 'deploy' || known.kind === 'subscription' || known.kind === 'revenue_share') && known.monetizationType ? { type: known.monetizationType } : null;
  }

  // @intent Dependencies of a paid package from version metadata, without its tarball; null for any other package
  async paidDependenciesWithoutTarball(
    packageName: string,
    version: string,
  ): Promise<{ dependencies: Record<string, string>; packageType?: string } | null> {
    const pkg = await this.classify(packageName, version);
    await this.assertAllowed(pkg);
    if (!isOrdered(pkg.kind)) return null;
    const outcome = await fetchVersionDependencies({
      registryUrl: this.options.registryUrl,
      packageName,
      version,
      token: (await this.token()) ?? undefined,
      fetchImpl: this.options.fetchImpl,
      timeoutMs: this.options.timeoutMs,
    });
    if (outcome.kind === 'ok') return { dependencies: outcome.dependencies, packageType: outcome.packageType };
    const why =
      outcome.kind === 'unreachable'
        ? `the marketplace could not be reached (${outcome.reason})`
        : outcome.kind === 'failed'
          ? `the marketplace answered HTTP ${outcome.status}`
          : 'the marketplace sent no dependency information';
    throw new PaidInstallError(
      'metadata_unavailable',
      `${pkg.packageId} is a paid package and its dependencies cannot be read before it is paid for: ${why}. ` +
        'The install order cannot be worked out safely, so nothing paid was ordered or downloaded. Try again later.',
    );
  }

  // @intent Download guard: a paid package that the whole-set plan did not clear never reaches the registry
  async check(packageName: string, version: string): Promise<void> {
    const packageId = `${packageName}@${version}`;
    if (this.cleared.has(packageId)) return;
    const pkg = await this.classify(packageName, version);
    await this.assertAllowed(pkg);
    if (!isOrdered(pkg.kind)) return;
    throw new PaidInstallError(
      'unpaid_download',
      `${packageId} is a paid package that has not been cleared for this install; refusing to download it. Re-run \`thonnas install\`.`,
    );
  }

  /**
   * Clear the whole install set with one plan call. Throws to stop the install (pending payment,
   * refusal, dry run); returns when every paid package is licensed or nothing is paid.
   */
  // @intent One whole-set gate before any paid tarball: classify all, plan the unlicensed paid ones once
  async planInstall(packages: Array<{ name: string; version: string }>): Promise<void> {
    const set: ClassifiedPackage[] = [];
    for (const p of packages) set.push(await this.classify(p.name, p.version));
    // The whole set is refused when any package of it is gated off, a dependency included (AC-15.3), before anything is ordered
    for (const p of set) await this.assertAllowed(p);
    const paid = set.filter((p) => isOrdered(p.kind));
    const unsupported = set.filter((p) => p.kind === 'unsupported');
    // A paid-on-deploy package is free to install: say so once, and list it for the --json result.
    for (const p of set.filter((x) => x.kind === 'deploy')) {
      if (!this.evaluations.includes(p.packageId)) {
        this.evaluations.push(p.packageId);
        this.out.info(`${p.packageId}: ${evaluationLabel(p, this.interval())} (not charged now).`);
      }
    }
    for (const p of unsupported) {
      this.out.warn(`${p.packageId} uses the pricing model ${p.monetizationType}, which the CLI does not order yet; it is not charged here.`);
    }
    if (this.options.interval && !set.some((p) => p.kind === 'subscription')) {
      this.out.warn(`--interval ${this.options.interval} only applies to subscription packages; this install has none, so it is ignored.`);
    }
    if (paid.length === 0) return;
    const paidIds = paid.map((p) => p.packageId);
    // The plan endpoint takes package names: one license covers every version of the package
    const paidNames = paid.map((p) => p.name);
    if (paid.every((p) => this.cleared.has(p.packageId))) return;

    if (this.options.dryRun) {
      this.out.info(`[dry run] This install includes ${paid.length} paid package(s). Would order them together for the linked project and stop until paid. Nothing was ordered and no paid package was downloaded.`);
      for (const p of set) {
        this.out.info(`  ${p.packageId}  ${isOrdered(p.kind) ? `${p.monetizationType}${p.kind === 'subscription' ? ` (per ${this.interval()})` : ''} (would be ordered)` : (p.kind === 'deploy' ? evaluationLabel(p, this.interval()) : notChargedLabel(p, false))}`);
      }
      throw new PaidInstallDryRunStop(
        paidIds,
        set.map((p) => ({ packageId: p.packageId, kind: p.kind, monetizationType: p.monetizationType })),
      );
    }

    if (paid.length > MAX_PLAN_LINES) {
      throw new PaidInstallError(
        'unsupported',
        `This install has ${paid.length} paid packages, more than the ${MAX_PLAN_LINES} one order can hold. Install them in smaller groups.`,
      );
    }

    const token = await this.token();
    if (!token) {
      throw new PaidInstallError('not_authenticated', `${describeSet(paidNames)} need payment. ${AuthTokenResolver.getAuthRequiredMessage()}`);
    }
    const link = await this.requireLink(paid[0].name, token);

    let outcome = await this.requestPlan(link, paidNames, token, false);
    if (outcome.kind === 'over_budget') {
      outcome = await this.handleOverBudget(link, paidNames, token, outcome);
    }
    outcome = await this.settleAutoCharge(link, paidNames, token, outcome);
    this.finish(set, paidNames, outcome);
    for (const id of paidIds) this.cleared.add(id);
  }

  // @intent The plan reads confirming with no link while a charge is in flight, charged, or unknown: one waiting state
  private isWaitingOnCharge(order: PendingOrder): boolean {
    const a = order.autoCharge;
    if (!a || order.status !== 'confirming') return false;
    return a.status === 'attempting' || a.status === 'charged' || (a.status === 'failed' && a.reason === 'unknown_result');
  }

  /**
   * After an automatic charge the license is granted by the paid event, not by the charge call. Wait (GET) until the plan
   * reads paid, then plan again: it now answers licensed and the install carries on in this run. Anything else returns the
   * outcome unchanged for `finish` to report (a refused charge shows its reason and the payment link, exit 3).
   */
  // @intent Continue the install in the same run after an automatic charge (AC-60.3)
  private async settleAutoCharge(link: ProjectLink, paidNames: string[], token: string, outcome: PurchasePlanOutcome): Promise<PurchasePlanOutcome> {
    if (outcome.kind !== 'pending' || !outcome.autoCharge) return outcome;
    this.autoCharge = outcome.autoCharge;
    if (!this.isWaitingOnCharge(outcome)) return outcome;

    const a = outcome.autoCharge;
    if (a.status === 'charged') {
      this.out.info(`Charged automatically: ${formatMinor(outcome.totalMinor, outcome.currency)} to your saved card.${a.receiptUrl ? ` Receipt: ${a.receiptUrl}` : ''}`);
    } else {
      this.out.info('Your saved card is being charged automatically...');
    }
    const result = await this.waitForPaid(link, outcome.planId, token);
    if (result === 'paid') {
      const again = await this.requestPlan(link, paidNames, token, false);
      if (again.kind === 'pending' && again.autoCharge) this.autoCharge = again.autoCharge;
      else if (again.kind === 'licensed') this.autoCharge = { ...a, status: 'charged' };
      return again;
    }
    if (result === 'refused' || result === 'expired') return this.requestPlan(link, paidNames, token, false);
    const what = describeSet(paidNames);
    const total = formatMinor(outcome.totalMinor, outcome.currency);
    this.out.info(`The charge for ${what} (${total}) is not confirmed yet. Wait a moment, then re-run \`thonnas install\`. No paid package was downloaded.`);
    throw new PaidInstallError(
      'payment_pending',
      `Payment for ${what} (${total}) is being confirmed; re-run \`thonnas install\` shortly.`,
      PAYMENT_PENDING_EXIT_CODE,
      { status: 'payment_pending', planId: outcome.planId, totalMinor: outcome.totalMinor, currency: outcome.currency, autoCharge: a },
    );
  }

  private async waitForPaid(link: ProjectLink, planId: string, token: string): Promise<'paid' | 'refused' | 'expired' | 'timeout'> {
    const budget = this.options.autoChargeWaitMs ?? DEFAULT_AUTO_CHARGE_WAIT_MS;
    const first = this.options.autoChargePollMs ?? DEFAULT_AUTO_CHARGE_POLL_MS;
    const sleep = this.options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    let waited = 0;
    let delay = first;
    while (waited < budget) {
      const wait = Math.min(delay, budget - waited);
      await sleep(wait);
      waited += wait;
      delay = Math.min(delay * 2, first * 5);
      const r = await fetchPurchasePlanStatus({
        registryUrl: this.options.registryUrl,
        projectId: link.projectId,
        planId,
        token,
        fetchImpl: this.options.fetchImpl,
        timeoutMs: this.options.timeoutMs,
      });
      if (r.kind !== 'ok') continue; // a lost answer is retried until the time is up
      if (r.status === 'paid') return 'paid';
      if (r.status === 'expired') return 'expired';
      const ac = r.autoCharge;
      if (r.status === 'open' && ac && ac.status !== 'attempting') return 'refused';
    }
    return 'timeout';
  }

  // @intent Why the saved card was not charged, in words; silent when charging was simply not set up
  private autoChargeNote(a: AutoChargeInfo | undefined): string | null {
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

  // @intent The project is found by its name now (the marketplace creates it the first time); only a refusal stops the install
  private async requireLink(packageName: string, token: string): Promise<ProjectLink> {
    try {
      return await ensureLinkedProject({ root: this.options.root ?? ProjectLinkStore.getRoot(), registryUrl: this.options.registryUrl, token, request: this.options.linkRequest });
    } catch (error) {
      if (error instanceof ProjectLinkError) throw new PaidInstallError('not_linked', `${packageName} is a paid package and this project's marketplace project could not be found. ${error.message}`);
      throw error;
    }
  }

  private interval(): SubscriptionInterval {
    return this.options.interval ?? 'month';
  }

  // @intent The interval is sent only for subscription packages; every other line carries none
  private intervalsFor(packageIds: string[]): Record<string, SubscriptionInterval> | undefined {
    const subs = [...this.classified.values()].filter((p) => p.kind === 'subscription' && packageIds.includes(p.name));
    return subs.length > 0 ? Object.fromEntries(subs.map((p) => [p.name, this.interval()])) : undefined;
  }

  private requestPlan(link: ProjectLink, packageIds: string[], token: string, confirmOverBudget: boolean): Promise<PurchasePlanOutcome> {
    return requestPurchasePlan({
      registryUrl: this.options.registryUrl,
      projectId: link.projectId,
      token,
      packageIds,
      intervals: this.intervalsFor(packageIds),
      confirmOverBudget,
      fetchImpl: this.options.fetchImpl,
      timeoutMs: this.options.timeoutMs,
    });
  }

  // @intent Over-budget spend needs a person: ask once for the whole set when interactive, otherwise refuse; --yes never counts
  private async handleOverBudget(
    link: ProjectLink,
    packageIds: string[],
    token: string,
    over: Extract<PurchasePlanOutcome, { kind: 'over_budget' }>,
  ): Promise<PurchasePlanOutcome> {
    const what = describeSet(packageIds);
    const figures = overBudgetFigures(over);
    if (!this.options.interactive) {
      throw new PaidInstallError(
        'over_budget',
        `${what} would exceed the project budget (${figures}). Nothing was ordered. ` +
          'This needs an explicit confirmation in an interactive terminal; --yes does not approve over-budget spend. ' +
          'Raise the project budget in the marketplace, or re-run interactively.',
      );
    }
    const confirm = this.options.confirmOverBudget ?? promptOverBudget;
    if (!(await confirm(over, packageIds))) {
      throw new PaidInstallError('over_budget', `Over-budget purchase of ${what} declined (${figures}). Nothing was ordered.`);
    }
    return this.requestPlan(link, packageIds, token, true);
  }

  // @intent Print the order: each paid line with type and locked price, the not-charged packages, one total
  private printOrder(set: ClassifiedPackage[], order: PendingOrder): void {
    const byName = new Map(order.lines.map((l: PlanLine) => [l.packageId, l]));
    const payLines = order.lines.filter((l) => l.lineStatus === 'pay');
    this.out.info(`Payment required for ${payLines.length} paid package${payLines.length === 1 ? '' : 's'}:`);
    for (const l of payLines) {
      const price = l.currency ? formatMinor(l.amountMinor, l.currency) : String(l.amountMinor);
      this.out.info(`  ${l.packageId}  ${l.monetizationType ?? ONE_TIME_INSTALL}  ${price}${l.interval ? ` per ${l.interval}` : ''}`);
    }
    const notCharged = set.filter((p) => byName.get(p.name)?.lineStatus !== 'pay');
    if (notCharged.length > 0) {
      this.out.info('Not charged:');
      for (const p of notCharged) {
        this.out.info(`  ${p.name}  ${notChargedLabel(p, byName.get(p.name)?.lineStatus === 'licensed')}`);
      }
    }
    if (order.interval && order.recurringMinor !== undefined) {
      // The budget counts the first year: twelve months for a monthly subscription (AC-44.3).
      const firstYear = order.interval === 'month' ? order.recurringMinor * 12 : order.recurringMinor;
      this.out.info(`Billed per ${order.interval} at ${formatMinor(order.recurringMinor, order.currency)}; first-year cost ${formatMinor(firstYear, order.currency)}. It renews until the package is removed from the project.`);
      this.out.info(`Total due now: ${formatMinor(order.totalMinor, order.currency)}`);
      return;
    }
    this.out.info(`Total: ${formatMinor(order.totalMinor, order.currency)}`);
  }

  // @intent Map the final plan outcome to proceed or a blocking error
  private finish(set: ClassifiedPackage[], paidIds: string[], outcome: PurchasePlanOutcome): void {
    const what = describeSet(paidIds);
    switch (outcome.kind) {
      case 'licensed':
      case 'not_required':
        return;
      case 'pending': {
        const total = formatMinor(outcome.totalMinor, outcome.currency);
        const payload = {
          status: 'payment_pending',
          planId: outcome.planId,
          lines: outcome.lines,
          totalMinor: outcome.totalMinor,
          currency: outcome.currency,
          checkoutUrl: outcome.checkoutUrl,
          ...(outcome.supersededPlanId ? { supersededPlanId: outcome.supersededPlanId } : {}),
          ...(outcome.interval ? { interval: outcome.interval } : {}),
          ...(outcome.recurringMinor !== undefined ? { recurringMinor: outcome.recurringMinor } : {}),
          ...(outcome.autoCharge ? { autoCharge: outcome.autoCharge } : {}),
        };
        if (outcome.supersededPlanId) {
          this.out.info('The set of paid packages changed since the last payment link, so the earlier link no longer applies. This is the updated order:');
        }
        if (outcome.status === 'confirming' || !outcome.checkoutUrl) {
          this.printOrder(set, outcome);
          this.out.info('The payment is being confirmed. Wait a moment, then re-run `thonnas install`. No paid package was downloaded.');
          throw new PaidInstallError(
            'payment_pending',
            `Payment for ${what} (${total}) is being confirmed; re-run \`thonnas install\` shortly.`,
            PAYMENT_PENDING_EXIT_CODE,
            payload,
          );
        }
        this.printOrder(set, outcome);
        const note = this.autoChargeNote(outcome.autoCharge);
        if (note) this.out.info(note);
        this.out.info('Complete the payment here:');
        this.out.info(`  ${outcome.checkoutUrl}`);
        this.out.info('Pay, then re-run `thonnas install`. No paid package was downloaded.');
        throw new PaidInstallError(
          'payment_pending',
          this.options.json
            ? `Payment required for ${what} (${total}). Pay at ${outcome.checkoutUrl}, then re-run \`thonnas install\`.`
            : `Payment pending for ${what} (${total}). Pay using the payment link above, then re-run \`thonnas install\`.`,
          PAYMENT_PENDING_EXIT_CODE,
          payload,
        );
      }
      case 'payment_confirming':
        this.out.info('A payment for an overlapping set of packages is being confirmed. Wait a moment, then re-run `thonnas install`. No paid package was downloaded.');
        throw new PaidInstallError(
          'payment_pending',
          `A payment covering ${what} is being confirmed; re-run \`thonnas install\` shortly.`,
          PAYMENT_PENDING_EXIT_CODE,
          { status: 'payment_confirming' },
        );
      case 'over_budget':
        throw new PaidInstallError('over_budget', `${what} is still over the project budget (${overBudgetFigures(outcome)}). Nothing was ordered.`);
      case 'feature_unavailable':
        throw outcome.error;
      case 'purchases_unavailable':
        throw new PaidInstallError(
          'purchases_unavailable',
          `Purchases are not available on this marketplace right now, so ${what} cannot be ordered. No paid package was downloaded.`,
        );
      case 'not_authenticated':
        throw new PaidInstallError('not_authenticated', `Not authenticated with the marketplace (login missing or expired). ${AuthTokenResolver.getAuthRequiredMessage()}`);
      case 'unreachable':
        throw new PaidInstallError(
          'unreachable',
          `Could not reach the marketplace to order ${what} (${outcome.reason}). Check your connection and registry setting, then try again. No paid package was downloaded.`,
        );
      case 'package_not_found':
        throw new PaidInstallError('failed', `The marketplace could not find one of the packages to order (${what}).`);
      case 'project_not_found':
        throw new PaidInstallError('not_linked', `This project was not found in your marketplace account (the remembered project may belong to another login). Run \`thonnas project link\` to look it up again, then re-run.`);
      case 'unsupported':
        throw new PaidInstallError(
          'unsupported',
          outcome.code === 'mixed_currencies'
            ? `The paid packages (${what}) are priced in different currencies and cannot be ordered together.`
            : `One of the packages (${what}) uses a pricing model that cannot be ordered from the CLI yet.`,
        );
      case 'mixed_payment_types': {
        const subs = set.filter((p) => p.kind === 'subscription');
        const first = subs[0]?.name ?? 'the subscription package';
        const flag = this.options.interval ? ` --interval ${this.options.interval}` : '';
        throw new PaidInstallError(
          'mixed_payment_types',
          `A subscription cannot be ordered together with other paid packages. Nothing was ordered. ` +
            `Install the subscription on its own first: \`thonnas install ${first}${flag}\`, then re-run \`thonnas install\` for the other paid packages.`,
          1,
          { status: 'mixed_payment_types', subscription: first },
        );
      }
      case 'interval_unavailable': {
        const offered = outcome.offered;
        throw new PaidInstallError(
          'interval_unavailable',
          `${outcome.packageId ?? what} is not offered per ${this.interval()}. ${offered.length > 0 ? `Offered: ${offered.join(', ')}. Re-run with \`--interval ${offered[0]}\`.` : 'The author offers no matching interval.'} Nothing was ordered.`,
          1,
          { status: 'interval_unavailable', offered },
        );
      }
      case 'checkout_unavailable':
        throw new PaidInstallError('failed', `The payment provider is temporarily unavailable, so ${what} could not be ordered. Try again in a moment.`);
      case 'failed':
        throw new PaidInstallError('failed', `Could not order ${what}: ${outcome.message}`);
    }
  }
}

