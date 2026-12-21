import type { PlanRules, BillingInterval } from './plan-rules';

// @usecase Checkout@1.0.0
// @intent What Thonnas plan a user has, as a pure function of neutral facts (the marketplace copy's `planOf` and `bestPlan` without the Reorder row shape).
// The eligibility rule is the owner's (2026-11-12): active, past due (until the engine cancels it) and ending (cancelled with a future end) are eligible, the
// trial included; an ended or absent plan is not.

export type PlanStatus = 'active' | 'past_due' | 'ending';

export type DateLike = Date | string | null | undefined;

/** The facts of one plan subscription; an adapter maps its engine's row to this. */
export interface PlanFacts {
  id: string;
  /** `cancelled` with a future `cancelEffectiveAt` is an ending plan; any status other than active, past_due, cancelled gives no plan. */
  status: string;
  isTrial: boolean;
  trialEndsAt?: DateLike;
  startedAt?: DateLike;
  lastRenewalAt?: DateLike;
  nextRenewalAt?: DateLike;
  cancelEffectiveAt?: DateLike;
  interval: BillingInterval;
}

export interface PlanView {
  subscriptionId: string;
  tier: string;
  interval: BillingInterval;
  status: PlanStatus;
  trial: boolean;
  /** subscription id plus the anchor date of the current period: stable inside a period, new after each renewal */
  periodId: string;
  periodStart: string;
  periodEnd: string | null;
  /** true when the plan was cancelled and still runs to its period end (status `ending`) */
  cancelAtPeriodEnd: boolean;
  amountMinor: number;
  currency: string;
  /** the offer the plan was bought on (a tier with offers), else absent */
  offer?: string;
}

/** `trialUsed`: the user already started their one trial (on any tier), so the tab does not offer it again. */
export interface PlanSubscriptionRead {
  userId: string;
  eligible: boolean;
  plan: PlanView | null;
  trialUsed: boolean;
}

export interface PlanCandidate {
  facts: PlanFacts;
  tier: string;
  offer?: string;
}

export const asDate = (v: DateLike): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The plan one subscription gives, or null when it no longer gives access (ended, paused, unknown status). Pure. */
export function planOf(facts: PlanFacts, tier: string, now: Date, rules: Pick<PlanRules, 'offerById' | 'planOfferAmountMinor' | 'planAmountMinor' | 'currency'>, offer?: string): PlanView | null {
  const cancelEffective = asDate(facts.cancelEffectiveAt);
  let status: PlanStatus;
  if (facts.status === 'cancelled') {
    if (!cancelEffective || cancelEffective.getTime() <= now.getTime()) return null;
    status = 'ending';
  } else if (facts.status === 'active') status = 'active';
  else if (facts.status === 'past_due') status = 'past_due';
  else return null;
  const started = asDate(facts.startedAt) ?? now;
  const periodStart = asDate(facts.lastRenewalAt) ?? started;
  const trialEnds = asDate(facts.trialEndsAt);
  const trial = !!facts.isTrial && !!trialEnds && now.getTime() < trialEnds.getTime();
  const periodEnd = status === 'ending' ? cancelEffective : trial ? trialEnds : asDate(facts.nextRenewalAt);
  // a source that knows neither a renewal nor a start (the contract's subscription has only its period end) anchors the period on its end
  const anchor = asDate(facts.lastRenewalAt) ?? asDate(facts.startedAt) ?? periodEnd ?? now;
  const offered = rules.offerById(offer);
  return {
    subscriptionId: facts.id,
    tier,
    interval: facts.interval,
    status,
    trial,
    periodId: `${facts.id}:${anchor.toISOString().slice(0, 10)}`,
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd ? periodEnd.toISOString() : null,
    cancelAtPeriodEnd: status === 'ending',
    amountMinor: offered ? rules.planOfferAmountMinor(offered) : rules.planAmountMinor(tier, facts.interval),
    currency: rules.currency.toUpperCase(),
    ...(offered ? { offer } : {}),
  };
}

/** The plan that counts when a user has several: one that renews (active, past due) before one that is ending; newest first. Pure. */
export function bestPlan(candidates: PlanCandidate[], now: Date, rules: Parameters<typeof planOf>[3]): PlanView | null {
  const plans = candidates
    .map((c) => ({ plan: planOf(c.facts, c.tier, now, rules, c.offer), started: asDate(c.facts.startedAt)?.getTime() ?? 0 }))
    .filter((p): p is { plan: PlanView; started: number } => p.plan !== null);
  plans.sort((a, b) => Number(a.plan.status === 'ending') - Number(b.plan.status === 'ending') || b.started - a.started);
  return plans[0]?.plan ?? null;
}

