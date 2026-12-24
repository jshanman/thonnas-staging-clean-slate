import { PlanCommerceError, createInMemoryPlanCommerce, createNoopFeatureFlagPort, createNoopThonnasEvents, type FeatureFlagPort, type InMemoryPlanCommerce } from '@thonnas/contracts';
import { PlanDomainError, PlanSubscriptionService, factsOfSubscription } from './plan-service';
import { createPlanRules } from './plan-rules';
import { FeatureUnavailableError, createTrialGate } from './trial-gate';
import { THONNAS_LIKE_CATALOG } from './plan-core.fixtures';

const rules = createPlanRules(THONNAS_LIKE_CATALOG);
const T0 = '2026-11-12T12:00:00.000Z';
const NOW = new Date(T0);

const flags = (enabled: boolean): FeatureFlagPort => ({ getBooleanValue: async () => enabled });

async function setup(options: { gate?: boolean } = {}): Promise<{ commerce: InMemoryPlanCommerce; service: PlanSubscriptionService; offers: Record<string, string> }> {
  const commerce = createInMemoryPlanCommerce(createNoopThonnasEvents(), { clock: () => T0 });
  const offers: Record<string, string> = {};
  for (const tier of THONNAS_LIKE_CATALOG.tiers) {
    for (const interval of ['month', 'year'] as const) {
      const o = await commerce.catalog.upsertPlanOffer({ productId: `prod_${tier.key}`, sku: rules.planSku(tier.key, interval), interval, priceMinor: rules.planAmountMinor(tier.key, interval), currency: 'USD', trialDays: 90, enabled: true });
      offers[`${tier.key}-${interval}`] = o.id;
    }
  }
  for (const offer of THONNAS_LIKE_CATALOG.offers) {
    const o = await commerce.catalog.upsertPlanOffer({ productId: 'prod_developer_offers', sku: rules.planOfferSku(offer.id), interval: 'month', priceMinor: rules.planOfferAmountMinor(offer), currency: 'USD', trialDays: offer.trialDays, enabled: true });
    offers[offer.id] = o.id;
  }
  const service = new PlanSubscriptionService({
    catalog: commerce.catalog,
    subscriptions: commerce.subscriptions,
    rules,
    trialGate: createTrialGate(flags(options.gate ?? true), { flagKey: 'revenue_share', defaultEnabled: true }),
    now: () => NOW,
  });
  return { commerce, service, offers };
}

const start = (service: PlanSubscriptionService, over: Record<string, unknown> = {}) =>
  service.startTrial({ userId: 'user-1', tier: 'starter', interval: 'month', idempotencyKey: 'k1', ...over });

describe('PlanSubscriptionService over the contract double', () => {
  it('a user with no subscription has no plan and has not used the trial', async () => {
    const { service } = await setup();
    expect(await service.read('user-1')).toEqual({ userId: 'user-1', eligible: false, plan: null, trialUsed: false });
  });

  it('starts the one trial, then reads it as an eligible trial plan', async () => {
    const { service } = await setup();
    const started = await start(service);
    expect(started.created).toBe(true);
    const read = await service.read('user-1');
    expect(read).toMatchObject({ eligible: true, trialUsed: true, plan: { tier: 'starter', trial: true, status: 'active', interval: 'month', amountMinor: 400 } });
    expect(read.plan!.subscriptionId).toBe(started.subscriptionId);
  });

  it('the same trial started again is the same subscription and not created again', async () => {
    const { service } = await setup();
    const first = await start(service);
    const again = await start(service);
    expect(again).toMatchObject({ subscriptionId: first.subscriptionId, orderId: first.orderId, created: false });
  });

  it('a trial of another tier is refused by the port as trial_already_used', async () => {
    const { service } = await setup();
    await start(service);
    await expect(start(service, { tier: 'pro', idempotencyKey: 'k2' })).rejects.toMatchObject({ code: 'trial_already_used' });
    await expect(start(service, { tier: 'pro', idempotencyKey: 'k2' })).rejects.toBeInstanceOf(PlanCommerceError);
  });

  it('a tier with offers sells only them, monthly, and the offer sets the price', async () => {
    const { service } = await setup();
    await expect(start(service, { tier: 'developer' })).rejects.toMatchObject({ code: 'invalid_plan' });
    await expect(start(service, { tier: 'developer', offer: 'developer-10-30', interval: 'year' })).rejects.toMatchObject({ code: 'invalid_plan' });
    await expect(start(service, { tier: 'developer', offer: 'nope' })).rejects.toBeInstanceOf(PlanDomainError);
    await start(service, { tier: 'developer', offer: 'developer-15-60' });
    expect(await service.read('user-1')).toMatchObject({ plan: { tier: 'developer', amountMinor: 1500, offer: 'developer-15-60', trial: true } });
  });

  it('an unknown tier or interval is invalid_plan; a plan nobody seeded is plan_not_available', async () => {
    const { service } = await setup();
    await expect(start(service, { tier: 'gold' })).rejects.toMatchObject({ code: 'invalid_plan' });
    await expect(start(service, { interval: 'week' })).rejects.toMatchObject({ code: 'invalid_plan' });
    const empty = new PlanSubscriptionService({ catalog: createInMemoryPlanCommerce(createNoopThonnasEvents()).catalog, subscriptions: createInMemoryPlanCommerce(createNoopThonnasEvents()).subscriptions, rules, trialGate: createTrialGate(flags(true), { flagKey: 'f', defaultEnabled: true }) });
    await expect(start(empty)).rejects.toMatchObject({ code: 'plan_not_available' });
  });

  describe('the gate (AC-3.3, AC-8.5)', () => {
    it('refuses a first trial while the flag is off and never calls the port', async () => {
      const { service, commerce } = await setup({ gate: false });
      const spy = jest.spyOn(commerce.subscriptions, 'startTrial');
      await expect(start(service)).rejects.toBeInstanceOf(FeatureUnavailableError);
      expect(spy).not.toHaveBeenCalled();
      expect(await service.read('user-1')).toMatchObject({ eligible: false });
    });

    it('a flag port that throws falls back to the configured default (the marketplace gate never threw)', async () => {
      const boom: FeatureFlagPort = { getBooleanValue: async () => { throw new Error('flag service down'); } };
      await expect(createTrialGate(boom, { flagKey: 'f', defaultEnabled: true }).assertNewTrialAllowed(false)).resolves.toBeUndefined();
      await expect(createTrialGate(boom, { flagKey: 'f', defaultEnabled: false }).assertNewTrialAllowed(false)).rejects.toBeInstanceOf(FeatureUnavailableError);
    });

    it('a trial of another offer is trial_already_used even while the flag is off (the one trial is checked before the gate)', async () => {
      const on = await setup();
      await start(on.service);
      const off = new PlanSubscriptionService({ catalog: on.commerce.catalog, subscriptions: on.commerce.subscriptions, rules, trialGate: createTrialGate(flags(false), { flagKey: 'revenue_share', defaultEnabled: true }), now: () => NOW });
      await expect(start(off, { tier: 'pro', idempotencyKey: 'k9' })).rejects.toMatchObject({ code: 'trial_already_used' });
    });

    it('lets the same trial restart idempotently after the flag went off', async () => {
      const on = await setup();
      const first = await start(on.service);
      const off = new PlanSubscriptionService({ catalog: on.commerce.catalog, subscriptions: on.commerce.subscriptions, rules, trialGate: createTrialGate(flags(false), { flagKey: 'revenue_share', defaultEnabled: true }), now: () => NOW });
      expect(await start(off)).toMatchObject({ subscriptionId: first.subscriptionId, created: false });
    });

    it('asks the flag by its configured key and default', async () => {
      const seen: Array<[string, boolean]> = [];
      const gate = createTrialGate({ getBooleanValue: async (key, def) => (seen.push([key, def]), true) }, { flagKey: 'plans.trial', defaultEnabled: false });
      await gate.assertNewTrialAllowed(false);
      await gate.assertNewTrialAllowed(true);
      expect(seen).toEqual([['plans.trial', false]]);
    });

    it('the noop flag port answers the default, so a project that wires nothing gets the configured launch default', async () => {
      const gate = createTrialGate(createNoopFeatureFlagPort(), { flagKey: 'x', defaultEnabled: false });
      await expect(gate.assertNewTrialAllowed(false)).rejects.toBeInstanceOf(FeatureUnavailableError);
    });
  });

  it('uses the enabled offer when a disabled twin has the same sku', async () => {
    const { service, commerce } = await setup();
    const sku = rules.planSku('starter', 'month');
    await commerce.catalog.upsertPlanOffer({ productId: 'prod_other', sku, interval: 'month', priceMinor: 999, currency: 'USD', trialDays: 7, enabled: false });
    await expect(start(service)).resolves.toMatchObject({ created: true });
    expect((await service.read('user-1')).plan!.amountMinor).toBe(400);
  });

  describe('cancel at the period end', () => {
    it('keeps the plan eligible as ending and calls the port once', async () => {
      const { service, commerce } = await setup();
      await start(service);
      const spy = jest.spyOn(commerce.subscriptions, 'cancelAtPeriodEnd');
      const read = await service.cancelAtPeriodEnd('user-1');
      expect(read).toMatchObject({ eligible: true, plan: { status: 'ending', cancelAtPeriodEnd: true } });
      const again = await service.cancelAtPeriodEnd('user-1');
      expect(again.plan).toEqual(read.plan);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('a subscription the catalog cannot place is no_plan, not subscription_ended', async () => {
      const { service, commerce } = await setup();
      const odd = await commerce.catalog.upsertPlanOffer({ productId: 'prod_x', sku: 'not-a-plan-sku', interval: 'month', priceMinor: 1, currency: 'USD', enabled: true });
      await commerce.subscriptions.startTrial({ userId: 'user-2', planOfferId: odd.id, idempotencyKey: 'kx' });
      await expect(service.cancelAtPeriodEnd('user-2')).rejects.toMatchObject({ code: 'no_plan' });
    });

    it('a user without a plan is no_plan; an ended plan is subscription_ended', async () => {
      const { service, commerce } = await setup();
      await expect(service.cancelAtPeriodEnd('user-1')).rejects.toMatchObject({ code: 'no_plan' });
      const started = await start(service);
      await commerce.forceStatus(started.subscriptionId, 'canceled');
      await expect(service.cancelAtPeriodEnd('user-1')).rejects.toMatchObject({ code: 'subscription_ended' });
    });
  });
});

describe('factsOfSubscription: the contract statuses as plan facts', () => {
  const sub = (status: Parameters<typeof factsOfSubscription>[0]['status']) => ({ id: 's', userId: 'u', planOfferId: 'o', status, currentPeriodEnd: '2026-12-01T00:00:00.000Z' });
  const offer = { interval: 'month' as const };
  it.each([
    ['trialing', { status: 'active', isTrial: true }],
    ['active', { status: 'active', isTrial: false }],
    ['past_due', { status: 'past_due', isTrial: false }],
    ['ending', { status: 'cancelled', isTrial: false, cancelEffectiveAt: '2026-12-01T00:00:00.000Z' }],
    ['canceled', { status: 'cancelled', isTrial: false, cancelEffectiveAt: null }],
    ['expired', { status: 'cancelled', isTrial: false, cancelEffectiveAt: null }],
  ] as const)('%s', (status, expected) => {
    expect(factsOfSubscription(sub(status), offer)).toMatchObject(expected);
  });
});

