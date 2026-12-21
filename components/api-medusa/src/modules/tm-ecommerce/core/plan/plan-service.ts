import { PlanCommerceError, type CommercePlanOffer, type PlanCatalogPort, type PlanSubscription, type PlanSubscriptionPort } from '@thonnas/contracts';
import { bestPlan, type PlanFacts, type PlanSubscriptionRead } from './plan-view';
import type { PlanRules } from './plan-rules';
import type { TrialGate } from './trial-gate';

// @usecase Checkout@1.0.0
// @intent The plan and trial use cases over the two contract ports (`PlanCatalogPort`, `PlanSubscriptionPort`): read a user's plan, start the one trial, cancel
// at the period end. The marketplace copy did the same over Medusa queries and the Reorder workflows; here an adapter supplies the ports (Phase 12).

/** The closed codes this service raises itself; the ports raise `PlanCommerceError` with the contract's own codes. */
export type PlanDomainErrorCode = 'invalid_plan' | 'plan_not_available' | 'no_plan' | 'subscription_ended';

export class PlanDomainError extends Error {
  constructor(readonly code: PlanDomainErrorCode, message: string) {
    super(message);
    this.name = 'PlanDomainError';
  }
}

export interface StartPlanTrialInput {
  userId: string;
  tier: unknown;
  interval: unknown;
  offer?: unknown;
  /** One key per user action: the same key and the same offer is the same trial. */
  idempotencyKey: string;
}

export interface PlanSubscriptionServiceDeps {
  catalog: PlanCatalogPort;
  subscriptions: PlanSubscriptionPort;
  rules: PlanRules;
  trialGate: TrialGate;
  now?: () => Date;
}

/** Map a contract subscription and its offer to the neutral plan facts. Pure. */
export function factsOfSubscription(sub: PlanSubscription, offer: Pick<CommercePlanOffer, 'interval'>): PlanFacts {
  const end = sub.currentPeriodEnd;
  const base = { id: sub.id, interval: offer.interval, isTrial: sub.status === 'trialing' };
  switch (sub.status) {
    case 'trialing':
      return { ...base, status: 'active', trialEndsAt: end, nextRenewalAt: end };
    case 'active':
      return { ...base, status: 'active', nextRenewalAt: end };
    case 'past_due':
      return { ...base, status: 'past_due', nextRenewalAt: end };
    case 'ending':
      return { ...base, status: 'cancelled', cancelEffectiveAt: end };
    default:
      // canceled and expired: no plan, whatever the period end says
      return { ...base, status: 'cancelled', cancelEffectiveAt: null };
  }
}

export class PlanSubscriptionService {
  private readonly now: () => Date;

  constructor(private readonly deps: PlanSubscriptionServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** The user's Thonnas plan and whether it makes them eligible. `trialUsed`: the user has a subscription (the contract allows one per user). */
  async read(userId: string, now: Date = this.now()): Promise<PlanSubscriptionRead> {
    const sub = await this.deps.subscriptions.get(userId);
    if (!sub) return { userId, eligible: false, plan: null, trialUsed: false };
    const offer = await this.deps.catalog.getPlanOffer(sub.planOfferId);
    const planOf = offer ? this.deps.rules.planOfSku(offer.sku) : null;
    const plan = offer && planOf ? bestPlan([{ facts: factsOfSubscription(sub, offer), tier: planOf.tier, offer: planOf.offer }], now, this.deps.rules) : null;
    return { userId, eligible: plan !== null, plan, trialUsed: true };
  }

  /**
   * Start the user's one trial. A tier with offers sells only them (monthly); a repeat of the same trial with the same `idempotencyKey` returns it (the contract
   * replays by key: the same offer with a NEW key is refused by the port as `trial_already_used`), a trial of another offer is refused here as
   * `trial_already_used` before the gate is asked, and a first trial meets the gate (FEAT-005 AC-3.3, AC-8.5).
   */
  async startTrial(input: StartPlanTrialInput): Promise<{ orderId: string; subscriptionId: string; created: boolean }> {
    const { rules } = this.deps;
    if (!rules.isPlanTier(input.tier) || !rules.isBillingInterval(input.interval)) throw new PlanDomainError('invalid_plan', 'unknown tier or interval');
    const tier = input.tier;
    const interval = input.interval;
    const tierOffers = rules.offersOfTier(tier);
    const offer = tierOffers.length > 0 ? rules.offerById(input.offer) : undefined;
    if (tierOffers.length > 0 && (!offer || offer.tier !== tier || interval !== 'month')) {
      throw new PlanDomainError('invalid_plan', `${tier} is sold as one of its offers: ${tierOffers.map((o) => o.id).join(', ')} (monthly)`);
    }
    const sku = offer ? rules.planOfferSku(offer.id) : rules.planSku(tier, interval);
    const planOffer = (await this.deps.catalog.listPlanOffers()).find((o) => o.enabled && o.sku === sku && o.interval === interval);
    if (!planOffer) throw new PlanDomainError('plan_not_available', 'This plan is not available');
    const existing = await this.deps.subscriptions.get(input.userId);
    // the one trial is used before the gate is asked (as in the marketplace): another offer is refused whatever the flag says
    if (existing && existing.planOfferId !== planOffer.id) throw new PlanCommerceError('trial_already_used');
    await this.deps.trialGate.assertNewTrialAllowed(existing !== undefined);
    const started = await this.deps.subscriptions.startTrial({ userId: input.userId, planOfferId: planOffer.id, idempotencyKey: input.idempotencyKey });
    const created = !(existing && existing.id === started.subscription.id);
    return { orderId: started.orderId, subscriptionId: started.subscription.id, created };
  }

  /**
   * Cancel the user's plan at the end of the paid period. Idempotent: a plan that is already ending answers with the same end date and the port is not called again.
   * A plan whose end has passed is `subscription_ended`, a user without a plan is `no_plan`.
   */
  async cancelAtPeriodEnd(userId: string, now: Date = this.now()): Promise<PlanSubscriptionRead> {
    const sub = await this.deps.subscriptions.get(userId);
    if (!sub) throw new PlanDomainError('no_plan', 'The user has no plan');
    const current = await this.read(userId, now);
    if (!current.plan) {
      // only a subscription that is over is `subscription_ended`; one the catalog cannot place (unknown offer or sku) is not a plan of this module
      if (['canceled', 'expired', 'ending'].includes(sub.status)) throw new PlanDomainError('subscription_ended', 'The plan has ended');
      throw new PlanDomainError('no_plan', 'The user has no plan');
    }
    if (current.plan.status !== 'ending') await this.deps.subscriptions.cancelAtPeriodEnd({ subscriptionId: sub.id });
    return this.read(userId, now);
  }
}

