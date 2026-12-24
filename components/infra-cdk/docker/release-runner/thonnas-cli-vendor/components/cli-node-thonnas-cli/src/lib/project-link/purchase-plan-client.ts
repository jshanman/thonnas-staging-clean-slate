/**
 * HTTP client for the marketplace purchase-plan endpoint
 * (`POST /api/v1/projects/:projectId/purchase-plans`) and the paid-package check that decides
 * whether a plan is needed at all.
 *
 * Request/response shapes follow the shared contract fixture (`purchase-plan.contract.json`,
 * kept byte-identical with the marketplace API repo). One call orders the whole set: `lines` holds
 * up to 20 packages, and the answer lists every line (pay / licensed / free) with one total.
 * Outcomes are returned as a typed union rather than thrown, so `thonnas install` can map each
 * one to a clear message and exit code.
 *
 * Paid detection: the package-detail endpoint the web package page calls is
 * `GET /api/v1/marketplace/packages/:scope/:name/:version`; it carries `monetization.type`.
 * `fetchMonetizationType` reads it and, for an older marketplace that does not send it, asks the
 * search endpoint (`items[].monetization.type`). `one_time_install` and `subscription_install` are ordered.
 * `fetchVersionDependencies` reads the additive `thonnas.dependencies` block of
 * `GET /registry/:scope/:name/:version`, so the dependencies of a paid package can be resolved
 * before its tarball (refused until paid) is requested.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { FeatureUnavailableError, featureUnavailableFromServer } from '../monetization-gates/feature-unavailable';
import { describeNetworkError } from './project-link-client';
import { keepMethodOnRedirect } from '../keep-method-on-redirect';

export const ONE_TIME_INSTALL = 'one_time_install';
export const SUBSCRIPTION_INSTALL = 'subscription_install';
/** Free to install as an evaluation; paid at the project's first production deploy (phase 4). */
export const ONE_TIME_DEPLOY = 'one_time_deploy';
/** Free to install as an evaluation; the recurring price starts at the first production deploy (phase 5). */
export const SUBSCRIPTION_DEPLOY = 'subscription_deploy';
export const REVENUE_SHARE = 'revenue_share';

export type SubscriptionInterval = 'month' | 'year';

export function isSubscriptionInterval(value: unknown): value is SubscriptionInterval {
  return value === 'month' || value === 'year';
}

/** The plan endpoint accepts at most this many lines per call. */
export const MAX_PLAN_LINES = 20;

export interface OverBudgetDetails {
  budgetMinor: number;
  currency: string;
  committedMinor: number;
  remainingMinor: number;
  requestedMinor: number;
}

export type PlanLineStatus = 'pay' | 'licensed' | 'free';

export interface PlanLine {
  packageId: string;
  monetizationType: string | null;
  /** 0 for licensed and free lines. */
  amountMinor: number;
  /** null for licensed and free lines. */
  currency: string | null;
  lineStatus: PlanLineStatus;
  /** A subscription line: its billing interval. */
  interval?: SubscriptionInterval;
}

export type AutoChargeStatus = 'attempting' | 'charged' | 'declined' | 'authentication_required' | 'failed' | 'not_attempted';

/** What happened to the automatic charge of the saved card; present only when charging is on (additive, unknown fields ignored). */
export interface AutoChargeInfo {
  status: AutoChargeStatus;
  reason?: string;
  receiptUrl?: string;
  declineCode?: string;
}

export interface PendingOrder {
  planId: string;
  /** open: waiting for payment; confirming: payment is being confirmed (no link). */
  status: 'open' | 'confirming';
  checkoutUrl: string | null;
  /** The plan total (same as totalMinor). */
  amountMinor: number;
  totalMinor: number;
  currency: string;
  lines: PlanLine[];
  /** Set when this plan replaced an open plan for an overlapping set of packages. */
  supersededPlanId?: string;
  autoCharge?: AutoChargeInfo;
  /** A subscription plan: the chosen interval and the recurring price (the first payment is `totalMinor`). */
  interval?: SubscriptionInterval;
  recurringMinor?: number;
}

export type PurchasePlanOutcome =
  /** FEAT-005: a gated-off feature, refused by the marketplace (403 `feature_unavailable`); the set is refused as a whole. */
  | { kind: 'feature_unavailable'; error: FeatureUnavailableError }
  | { kind: 'licensed'; packageIds: string[] }
  | { kind: 'not_required' }
  | ({ kind: 'pending' } & PendingOrder)
  | ({ kind: 'over_budget' } & OverBudgetDetails)
  | { kind: 'payment_confirming'; message?: string }
  | { kind: 'purchases_unavailable'; message?: string }
  | { kind: 'not_authenticated' }
  | { kind: 'unreachable'; reason: string }
  | { kind: 'package_not_found' }
  | { kind: 'project_not_found' }
  | { kind: 'unsupported'; code: 'monetization_not_supported' | 'mixed_currencies'; message?: string }
  /** A subscription cannot be ordered together with another paid package: install it on its own. */
  | { kind: 'mixed_payment_types'; message?: string }
  /** The author does not offer the asked interval; `offered` lists the ones available. */
  | { kind: 'interval_unavailable'; packageId?: string; offered: SubscriptionInterval[]; message?: string }
  | { kind: 'checkout_unavailable'; message?: string }
  | { kind: 'failed'; status?: number; message: string };

export interface PurchasePlanRequest {
  registryUrl: string;
  projectId: string;
  token: string;
  /** Every paid package of the install (1 to 20); free, revenue-share and licensed ones may be listed too. */
  packageIds: string[];
  /** The billing interval for subscription packages, by package id (others carry none). */
  intervals?: Record<string, SubscriptionInterval>;
  confirmOverBudget?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function base(registryUrl: string): string {
  return registryUrl.trim().replace(/\/+$/, '');
}

export async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

export interface Envelope {
  error?: { code?: string; message?: unknown; details?: Record<string, unknown> };
}

export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function toLines(raw: unknown): PlanLine[] | null {
  if (!Array.isArray(raw)) return null;
  const lines: PlanLine[] = [];
  for (const item of raw) {
    const l = (item ?? {}) as Record<string, unknown>;
    const amountMinor = num(l.amountMinor);
    const lineStatus = l.lineStatus;
    if (typeof l.packageId !== 'string' || amountMinor === undefined) return null;
    if (lineStatus !== 'pay' && lineStatus !== 'licensed' && lineStatus !== 'free') return null;
    lines.push({
      packageId: l.packageId,
      monetizationType: typeof l.monetizationType === 'string' ? l.monetizationType : null,
      amountMinor,
      currency: typeof l.currency === 'string' ? l.currency : null,
      lineStatus,
      ...(isSubscriptionInterval(l.interval) ? { interval: l.interval } : {}),
    });
  }
  return lines;
}

const AUTO_CHARGE_STATUSES: readonly string[] = ['attempting', 'charged', 'declined', 'authentication_required', 'failed', 'not_attempted'];

// @intent Read the additive autoCharge block; an unknown status or a malformed block is ignored, never trusted
export function toAutoCharge(raw: unknown): AutoChargeInfo | undefined {
  const a = (raw ?? {}) as Record<string, unknown>;
  if (typeof a.status !== 'string' || !AUTO_CHARGE_STATUSES.includes(a.status)) return undefined;
  return {
    status: a.status as AutoChargeStatus,
    ...(typeof a.reason === 'string' ? { reason: a.reason } : {}),
    ...(typeof a.receiptUrl === 'string' ? { receiptUrl: a.receiptUrl } : {}),
    ...(typeof a.declineCode === 'string' ? { declineCode: a.declineCode } : {}),
  };
}

// @intent Never trust the body shape: a malformed 201 must not be shown as a payable order
function toPending(body: Record<string, unknown>): PendingOrder | null {
  // A plan whose automatic charge already settled can read `paid` in the very answer: treat it as the waiting state
  // (the gate then confirms with one status read and plans again, which answers licensed).
  const status = body.status === 'paid' && toAutoCharge(body.autoCharge)?.status === 'charged' ? 'confirming' : body.status;
  const totalMinor = num(body.totalMinor) ?? num(body.amountMinor);
  const lines = toLines(body.lines);
  if (typeof body.planId !== 'string' || (status !== 'open' && status !== 'confirming')) return null;
  if (totalMinor === undefined || typeof body.currency !== 'string' || !lines) return null;
  const checkoutUrl = typeof body.checkoutUrl === 'string' ? body.checkoutUrl : null;
  if (status === 'open' && !checkoutUrl) return null;
  return {
    planId: body.planId,
    status,
    checkoutUrl,
    amountMinor: totalMinor,
    totalMinor,
    currency: body.currency,
    lines,
    ...(typeof body.supersededPlanId === 'string' ? { supersededPlanId: body.supersededPlanId } : {}),
    ...(toAutoCharge(body.autoCharge) ? { autoCharge: toAutoCharge(body.autoCharge) } : {}),
    ...(isSubscriptionInterval(body.interval) ? { interval: body.interval } : {}),
    ...(num(body.recurringMinor) !== undefined ? { recurringMinor: num(body.recurringMinor) } : {}),
  };
}

export type PlanStatusOutcome =
  | { kind: 'ok'; status: 'open' | 'confirming' | 'paid' | 'expired'; autoCharge?: AutoChargeInfo }
  | { kind: 'unreachable'; reason: string }
  | { kind: 'failed'; status: number };

export interface PlanStatusRequest {
  registryUrl: string;
  projectId: string;
  planId: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// @intent Read a plan's status (GET) while waiting for an automatic charge to settle; changes nothing
export async function fetchPurchasePlanStatus(req: PlanStatusRequest): Promise<PlanStatusOutcome> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const url = `${base(req.registryUrl)}/api/v1/projects/${encodeURIComponent(req.projectId)}/purchase-plans/${encodeURIComponent(req.planId)}`;
  let res: Response;
  try {
    res = await doFetch(url, { headers: { Authorization: `Bearer ${req.token}` }, signal: AbortSignal.timeout(req.timeoutMs ?? 15000) });
  } catch (error: unknown) {
    return { kind: 'unreachable', reason: describeNetworkError(error) };
  }
  if (!res.ok) return { kind: 'failed', status: res.status };
  const body = (await readJson(res)) as Record<string, unknown> | undefined;
  const status = body?.status;
  if (status !== 'open' && status !== 'confirming' && status !== 'paid' && status !== 'expired') return { kind: 'failed', status: res.status };
  const autoCharge = toAutoCharge(body?.autoCharge);
  return { kind: 'ok', status, ...(autoCharge ? { autoCharge } : {}) };
}

// @intent Create or reuse the purchase plan for the whole set of paid packages and map every response to a typed outcome
export async function requestPurchasePlan(req: PurchasePlanRequest): Promise<PurchasePlanOutcome> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const url = `${base(req.registryUrl)}/api/v1/projects/${encodeURIComponent(req.projectId)}/purchase-plans`;

  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify({
        lines: req.packageIds.map((packageId) => ({ packageId, ...(req.intervals?.[packageId] ? { interval: req.intervals[packageId] } : {}) })),
        confirmOverBudget: req.confirmOverBudget === true,
      }),
      signal: AbortSignal.timeout(req.timeoutMs ?? 15000),
    });
  } catch (error: unknown) {
    return { kind: 'unreachable', reason: describeNetworkError(error) };
  }

  const json = await readJson(res);
  const envelope = (json && typeof json === 'object' ? json : {}) as Envelope & Record<string, unknown>;
  const code = envelope.error?.code;
  const message = typeof envelope.error?.message === 'string' ? envelope.error.message : undefined;

  if (res.status === 200 || res.status === 201) {
    if (envelope.status === 'licensed') {
      const ids = Array.isArray(envelope.packageIds)
        ? envelope.packageIds.filter((i): i is string => typeof i === 'string')
        : [];
      const single = typeof envelope.packageId === 'string' ? [envelope.packageId] : [];
      return { kind: 'licensed', packageIds: ids.length > 0 ? ids : single };
    }
    if (envelope.status === 'not_required') return { kind: 'not_required' };
    const pending = toPending(envelope);
    if (pending) return { kind: 'pending', ...pending };
    return { kind: 'failed', status: res.status, message: 'The marketplace sent an unexpected purchase-plan response.' };
  }
  if (res.status === 401) return { kind: 'not_authenticated' };
  // @intent Map a gated-off path to its own outcome, not a payment one
  const unavailable = featureUnavailableFromServer(res.status, json);
  if (unavailable) return { kind: 'feature_unavailable', error: unavailable };
  if (res.status === 409 && code === 'over_budget') {
    const d = envelope.error?.details ?? {};
    const budgetMinor = num(d.budgetMinor);
    const committedMinor = num(d.committedMinor);
    const remainingMinor = num(d.remainingMinor);
    const requestedMinor = num(d.requestedMinor);
    if (
      budgetMinor === undefined || committedMinor === undefined || remainingMinor === undefined ||
      requestedMinor === undefined || typeof d.currency !== 'string'
    ) {
      return { kind: 'failed', status: 409, message: message ?? 'The purchase is over the project budget.' };
    }
    return { kind: 'over_budget', budgetMinor, committedMinor, remainingMinor, requestedMinor, currency: d.currency };
  }
  if (res.status === 409 && code === 'payment_confirming') return { kind: 'payment_confirming', message };
  if (res.status === 403 && code === 'purchases_unavailable') return { kind: 'purchases_unavailable', message };
  if (res.status === 422 && (code === 'mixed_currencies' || code === 'monetization_not_supported')) {
    return { kind: 'unsupported', code, message };
  }
  if (res.status === 422 && code === 'mixed_payment_types') return { kind: 'mixed_payment_types', message };
  if (res.status === 422 && code === 'interval_unavailable') {
    const d = envelope.error?.details ?? {};
    const offered = Array.isArray(d.offered) ? d.offered.filter(isSubscriptionInterval) : [];
    return { kind: 'interval_unavailable', ...(typeof d.packageId === 'string' ? { packageId: d.packageId } : {}), offered, message };
  }
  if (res.status === 404) return code === 'package_not_found' ? { kind: 'package_not_found' } : { kind: 'project_not_found' };
  if (res.status === 502 && code === 'checkout_unavailable') return { kind: 'checkout_unavailable', message };
  return {
    kind: 'failed',
    status: res.status,
    message: message ?? `The marketplace returned an error (HTTP ${res.status}).`,
  };
}

export interface MonetizationLookup {
  registryUrl: string;
  /** Scoped name, e.g. `@vendor/paid-pkg`. */
  packageName: string;
  version: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// @intent Split `@scope/name`; unscoped names are never marketplace listings
export function splitScopedName(packageName: string): { scope: string; name: string } | null {
  const m = packageName.match(/^@([^/]+)\/([^/]+)$/);
  return m ? { scope: m[1], name: m[2] } : null;
}

/** The recurring price a package declared, when the version detail carries it. */
export interface DeclaredSubscriptionPrice {
  currency: string;
  monthlyAmountMinorUnits?: number;
  yearlyAmountMinorUnits?: number;
}

export interface DeclaredMonetization {
  type: string;
  subscriptionPrice?: DeclaredSubscriptionPrice;
  /** FEAT-005: false when the marketplace says this caller cannot buy this package now (the feature is off); absent on an older server. */
  purchasable?: boolean;
  /** The monetization feature that is off, sent only with `purchasable: false`. */
  unavailableFeature?: string;
}

// @intent Read the declared type and, when present and well formed, the recurring price
function monetizationOf(body: unknown): DeclaredMonetization | undefined {
  const m = (body as { monetization?: { type?: unknown; subscriptionPrice?: unknown; purchasable?: unknown; unavailableFeature?: unknown } } | null)?.monetization;
  if (!m || typeof m.type !== 'string') return undefined;
  // Only an explicit false counts
  // @intent Read the marketplace's own availability of the package
  const availability = {
    ...(m.purchasable === false ? { purchasable: false as const } : {}),
    ...(m.purchasable === false && typeof m.unavailableFeature === 'string' ? { unavailableFeature: m.unavailableFeature } : {}),
  };
  const sp = m.subscriptionPrice as Record<string, unknown> | undefined;
  if (sp && typeof sp === 'object' && typeof sp.currency === 'string') {
    const monthly = num(sp.monthlyAmountMinorUnits);
    const yearly = num(sp.yearlyAmountMinorUnits);
    if (monthly !== undefined || yearly !== undefined) {
      return {
        type: m.type,
        subscriptionPrice: {
          currency: sp.currency,
          ...(monthly !== undefined ? { monthlyAmountMinorUnits: monthly } : {}),
          ...(yearly !== undefined ? { yearlyAmountMinorUnits: yearly } : {}),
        },
        ...availability,
      };
    }
  }
  return { type: m.type, ...availability };
}

/**
 * The package's monetization type, `'free'` when the marketplace lists it as not paid, or `null`
 * when it cannot be determined (marketplace unreachable, unexpected response).
 */
// @intent Decide whether a plan is needed; an unknown answer never blocks the caller
export async function fetchMonetizationType(req: MonetizationLookup): Promise<string | null> {
  return (await fetchMonetization(req))?.type ?? null;
}

/** Like `fetchMonetizationType`, and also the recurring price when the version detail declares one. */
export async function fetchMonetization(req: MonetizationLookup): Promise<DeclaredMonetization | null> {
  const parts = splitScopedName(req.packageName);
  if (!parts) return null;
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  const timeout = req.timeoutMs ?? 10000;
  const root = base(req.registryUrl);

  try {
    const detailUrl = `${root}/api/v1/marketplace/packages/${encodeURIComponent(parts.scope)}/${encodeURIComponent(parts.name)}/${encodeURIComponent(req.version)}`;
    const detail = await doFetch(detailUrl, { headers, signal: AbortSignal.timeout(timeout) });
    if (detail.ok) {
      const fromDetail = monetizationOf(await readJson(detail));
      if (fromDetail) return fromDetail;
    } else if (detail.status !== 404) {
      return null;
    }

    // An older detail response has no monetization: ask the search endpoint for one_time_install listings.
    const search = new URLSearchParams({ query: parts.name, limit: '50' });
    search.append('monetizationModels', ONE_TIME_INSTALL);
    search.append('monetizationModels', SUBSCRIPTION_INSTALL);
    const res = await doFetch(`${root}/api/v1/marketplace/search?${search.toString()}`, {
      headers,
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    const body = (await readJson(res)) as
      | { items?: Array<{ scope?: string; name?: string; monetization?: { type?: string } }> }
      | undefined;
    if (!body || !Array.isArray(body.items)) return null;
    const hit = body.items.find((i) => i.scope === parts.scope && i.name === parts.name);
    return { type: hit?.monetization?.type ?? 'free' };
  } catch {
    return null;
  }
}

export interface VersionDependenciesRequest {
  registryUrl: string;
  packageName: string;
  version: string;
  token?: string;
  projectId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type VersionDependenciesOutcome =
  | { kind: 'ok'; dependencies: Record<string, string>; packageType?: string }
  | { kind: 'missing_block' }
  | { kind: 'unreachable'; reason: string }
  | { kind: 'failed'; status: number };

// @intent Read a paid package's dependencies from version metadata (the listing), never its tarball
export async function fetchVersionDependencies(req: VersionDependenciesRequest): Promise<VersionDependenciesOutcome> {
  const parts = splitScopedName(req.packageName);
  if (!parts) return { kind: 'missing_block' };
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  if (req.projectId) headers['X-Thonnas-Project'] = req.projectId;
  const url = `${base(req.registryUrl)}/registry/${encodeURIComponent(parts.scope)}/${encodeURIComponent(parts.name)}/${encodeURIComponent(req.version)}`;
  let res: Response;
  try {
    res = await doFetch(url, { headers, signal: AbortSignal.timeout(req.timeoutMs ?? 15000) });
  } catch (error: unknown) {
    return { kind: 'unreachable', reason: describeNetworkError(error) };
  }
  if (!res.ok) return { kind: 'failed', status: res.status };
  const body = (await readJson(res)) as { version?: unknown; thonnas?: { dependencies?: unknown; package_type?: unknown } } | undefined;
  const block = body?.thonnas?.dependencies;
  // The registry omits the block for a package without dependencies (an empty map is stored as none).
  // A valid version document for this exact version without a block therefore means no dependencies;
  // the real manifest is re-read after payment and resolution re-runs if it differs (AC-61.5).
  if (block === undefined && body && body.version === req.version) {
    const type = typeof body.thonnas?.package_type === 'string' ? body.thonnas.package_type : undefined;
    return { kind: 'ok', dependencies: {}, packageType: type };
  }
  if (!block || typeof block !== 'object' || Array.isArray(block)) return { kind: 'missing_block' };
  const dependencies: Record<string, string> = {};
  for (const [name, range] of Object.entries(block)) {
    if (typeof range !== 'string') return { kind: 'missing_block' };
    dependencies[name] = range;
  }
  const packageType = typeof body?.thonnas?.package_type === 'string' ? body.thonnas.package_type : undefined;
  return { kind: 'ok', dependencies, packageType };
}

