/**
 * Client of `POST /api/v1/projects/:id/deploy-authorizations` (FEAT-003 Phase 4b, US-49, US-50). The server decides from the project's
 * installs what a production deploy owes; this client sends the environment, reads the contract in
 * `test/fixtures/contracts/deploy-authorization.contract.json` and returns one typed outcome. A malformed answer is never read as an
 * allow or as a payable order, and fields the client does not know are ignored.
 *
 * @usecase Project@1.0.0
 * @action authorize_deploy
 */

import { FeatureUnavailableError, featureUnavailableFromServer } from '../monetization-gates/feature-unavailable';
import { base, Envelope, num, OverBudgetDetails, readJson, toAutoCharge, AutoChargeInfo } from './purchase-plan-client';
import { describeNetworkError } from './project-link-client';
import { keepMethodOnRedirect } from '../keep-method-on-redirect';

export interface DeployPlanLine {
  packageId: string;
  amountMinor: number;
}

/** The consolidated plan a production deploy is held for. */
export interface DeployPlan {
  planId: string;
  totalMinor: number;
  currency: string;
  lines: DeployPlanLine[];
  /** Present while a person can pay; absent while a saved-card charge is being confirmed. */
  checkoutUrl?: string;
  supersededPlanId?: string;
  autoCharge?: AutoChargeInfo;
}

export type DeployAuthorizationOutcome =
  /** FEAT-005: a gated-off feature, refused by the marketplace (403 `feature_unavailable`). */
  | { kind: 'feature_unavailable'; error: FeatureUnavailableError }
  | { kind: 'allow'; environment: string; gated: boolean; token?: string; expiresAt?: string; licensed: string[] }
  | { kind: 'payment_pending'; plan: DeployPlan }
  | { kind: 'payment_confirming'; plan: DeployPlan }
  | ({ kind: 'over_budget' } & OverBudgetDetails)
  | { kind: 'purchases_unavailable'; message?: string }
  | { kind: 'owner_email_required'; message?: string }
  // Phase 6 (US-55): a revenue-share package is installed and the owner has no Thonnas plan; the message and the plan tab link are printed
  | { kind: 'subscription_required'; message?: string; packageIds: string[]; planTabUrl?: string }
  // Phase 6: the plan could not be checked (the marketplace fails closed for a revenue-share deploy); retry
  | { kind: 'plan_unavailable'; message?: string }
  | { kind: 'checkout_unavailable'; message?: string }
  | { kind: 'not_authenticated' }
  | { kind: 'project_not_found' }
  | { kind: 'unreachable'; reason: string }
  | { kind: 'failed'; status?: number; message: string };

export interface DeployAuthorizationRequest {
  registryUrl: string;
  projectId: string;
  token: string;
  /** The environment as the user typed it; the server canonicalizes it (`prod` is production). */
  env: string;
  confirmOverBudget?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// @intent Read the plan block of a 402 answer; a block without a plan id, a total or lines is not trusted
function toDeployPlan(details: Record<string, unknown> | undefined): DeployPlan | null {
  const d = details ?? {};
  const totalMinor = num(d.totalMinor);
  if (typeof d.planId !== 'string' || totalMinor === undefined || typeof d.currency !== 'string' || !Array.isArray(d.lines)) return null;
  const lines: DeployPlanLine[] = [];
  for (const raw of d.lines) {
    const l = (raw ?? {}) as Record<string, unknown>;
    const amountMinor = num(l.amountMinor);
    if (typeof l.packageId !== 'string' || amountMinor === undefined) return null;
    lines.push({ packageId: l.packageId, amountMinor });
  }
  const autoCharge = toAutoCharge(d.autoCharge);
  return {
    planId: d.planId,
    totalMinor,
    currency: d.currency,
    lines,
    ...(typeof d.checkoutUrl === 'string' && d.checkoutUrl ? { checkoutUrl: d.checkoutUrl } : {}),
    ...(typeof d.supersededPlanId === 'string' ? { supersededPlanId: d.supersededPlanId } : {}),
    ...(autoCharge ? { autoCharge } : {}),
  };
}

// @intent Ask the marketplace whether this project may deploy to this environment, and map every answer to a typed outcome
export async function requestDeployAuthorization(req: DeployAuthorizationRequest): Promise<DeployAuthorizationOutcome> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const url = `${base(req.registryUrl)}/api/v1/projects/${encodeURIComponent(req.projectId)}/deploy-authorizations`;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify({ env: req.env, confirmOverBudget: req.confirmOverBudget === true }),
      signal: AbortSignal.timeout(req.timeoutMs ?? 15000),
    });
  } catch (error: unknown) {
    return { kind: 'unreachable', reason: describeNetworkError(error) };
  }

  const json = await readJson(res);
  const body = (json && typeof json === 'object' ? json : {}) as Envelope & Record<string, unknown>;
  const code = body.error?.code;
  const message = typeof body.error?.message === 'string' ? body.error.message : undefined;

  if (res.status === 200) {
    if (body.decision !== 'allow' || typeof body.environment !== 'string' || typeof body.gated !== 'boolean') {
      return { kind: 'failed', status: 200, message: 'The marketplace sent an unexpected deploy-authorization response.' };
    }
    // A gated allow must carry a token; an allow without one is not trusted.
    if (body.gated && typeof body.token !== 'string') {
      return { kind: 'failed', status: 200, message: 'The marketplace allowed the deploy without a token.' };
    }
    return {
      kind: 'allow',
      environment: body.environment,
      gated: body.gated,
      ...(typeof body.token === 'string' ? { token: body.token } : {}),
      ...(typeof body.expiresAt === 'string' ? { expiresAt: body.expiresAt } : {}),
      licensed: Array.isArray(body.licensed) ? body.licensed.filter((i): i is string => typeof i === 'string') : [],
    };
  }
  if (res.status === 401) return { kind: 'not_authenticated' };
  // @intent FEAT-005 AC-15.1: the one refusal of a gated-off path
  const unavailable = featureUnavailableFromServer(res.status, json);
  if (unavailable) return { kind: 'feature_unavailable', error: unavailable };
  if (res.status === 402 && (code === 'payment_pending' || code === 'payment_confirming')) {
    const plan = toDeployPlan(body.error?.details);
    if (!plan) return { kind: 'failed', status: 402, message: message ?? 'The marketplace sent an unexpected payment answer.' };
    if (code === 'payment_pending' && !plan.checkoutUrl) return { kind: 'failed', status: 402, message: 'The marketplace asked for a payment without a payment link.' };
    return code === 'payment_pending' ? { kind: 'payment_pending', plan } : { kind: 'payment_confirming', plan };
  }
  if (res.status === 409 && code === 'over_budget') {
    const d = body.error?.details ?? {};
    const budgetMinor = num(d.budgetMinor);
    const committedMinor = num(d.committedMinor);
    const remainingMinor = num(d.remainingMinor);
    const requestedMinor = num(d.requestedMinor);
    if (budgetMinor === undefined || committedMinor === undefined || remainingMinor === undefined || requestedMinor === undefined || typeof d.currency !== 'string') {
      return { kind: 'failed', status: 409, message: message ?? 'The deploy is over the project budget.' };
    }
    return { kind: 'over_budget', budgetMinor, committedMinor, remainingMinor, requestedMinor, currency: d.currency };
  }
  if (res.status === 402 && code === 'subscription_required') {
    const d = body.error?.details ?? {};
    const planTabUrl = typeof d.planTabUrl === 'string' && /^https?:\/\//.test(d.planTabUrl) ? d.planTabUrl : undefined;
    const packageIds = Array.isArray(d.packageIds) ? d.packageIds.filter((i): i is string => typeof i === 'string') : [];
    return { kind: 'subscription_required', message, packageIds, ...(planTabUrl ? { planTabUrl } : {}) };
  }
  if (res.status === 503 && code === 'plan_unavailable') return { kind: 'plan_unavailable', message };
  if (res.status === 403 && code === 'purchases_unavailable') return { kind: 'purchases_unavailable', message };
  if (res.status === 422 && code === 'owner_email_required') return { kind: 'owner_email_required', message };
  if (res.status === 404) return { kind: 'project_not_found' };
  if (res.status === 502 && code === 'checkout_unavailable') return { kind: 'checkout_unavailable', message };
  return { kind: 'failed', status: res.status, message: message ?? `The marketplace returned an error (HTTP ${res.status}).` };
}

