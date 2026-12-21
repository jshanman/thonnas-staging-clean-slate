import { bestPlan, planOf, type PlanFacts } from './plan-view';
import { createPlanRules } from './plan-rules';
import { THONNAS_LIKE_CATALOG } from './plan-core.fixtures';

const rules = createPlanRules(THONNAS_LIKE_CATALOG);
const NOW = new Date('2026-11-12T12:00:00.000Z');
const base: PlanFacts = {
  id: 'sub_1',
  status: 'active',
  isTrial: false,
  trialEndsAt: null,
  startedAt: '2026-10-01T08:00:00.000Z',
  lastRenewalAt: null,
  nextRenewalAt: '2026-11-01T08:00:00.000Z',
  cancelEffectiveAt: null,
  interval: 'month',
};

describe('planOf: what one subscription gives (ported from the marketplace spec)', () => {
  it('a plan bought on an offer is priced by the offer and names it; one bought before the offers is priced by the tier', () => {
    expect(planOf(base, 'developer', NOW, rules, 'developer-15-60')).toMatchObject({ tier: 'developer', amountMinor: 1500, offer: 'developer-15-60' });
    const legacy = planOf(base, 'developer', NOW, rules)!;
    expect(legacy.amountMinor).toBe(2000);
    expect(legacy).not.toHaveProperty('offer');
    expect(planOf(base, 'developer', NOW, rules, 'unknown-offer')!.amountMinor).toBe(2000);
  });

  it('an active subscription is an eligible plan with the period of its last renewal', () => {
    const p = planOf({ ...base, lastRenewalAt: '2026-11-01T08:00:00.000Z', nextRenewalAt: '2026-12-01T08:00:00.000Z' }, 'developer', NOW, rules)!;
    expect(p).toMatchObject({ tier: 'developer', interval: 'month', status: 'active', trial: false, periodStart: '2026-11-01T08:00:00.000Z', periodEnd: '2026-12-01T08:00:00.000Z', amountMinor: 2000, currency: 'USD' });
    expect(p.periodId).toBe('sub_1:2026-11-01');
  });

  it('a trial is its own period that ends with the trial; one whose end has passed is not a trial any more', () => {
    expect(planOf({ ...base, isTrial: true, trialEndsAt: '2027-02-10T08:00:00.000Z', nextRenewalAt: '2027-02-10T08:00:00.000Z' }, 'starter', NOW, rules)).toMatchObject({ trial: true, status: 'active', periodId: 'sub_1:2026-10-01', periodEnd: '2027-02-10T08:00:00.000Z' });
    expect(planOf({ ...base, isTrial: true, trialEndsAt: '2026-11-01T00:00:00.000Z', lastRenewalAt: '2026-11-01T08:00:00.000Z' }, 'starter', NOW, rules)!.trial).toBe(false);
  });

  it('past due still counts; cancelled with a future end is ending; ended, paused and unknown give nothing', () => {
    expect(planOf({ ...base, status: 'past_due' }, 'pro', NOW, rules)).toMatchObject({ status: 'past_due', tier: 'pro' });
    expect(planOf({ ...base, status: 'cancelled', cancelEffectiveAt: '2026-11-20T00:00:00.000Z' }, 'starter', NOW, rules)).toMatchObject({ status: 'ending', periodEnd: '2026-11-20T00:00:00.000Z', cancelAtPeriodEnd: true });
    expect(planOf({ ...base, status: 'cancelled', cancelEffectiveAt: '2026-11-01T00:00:00.000Z' }, 'starter', NOW, rules)).toBeNull();
    expect(planOf({ ...base, status: 'cancelled', cancelEffectiveAt: null }, 'starter', NOW, rules)).toBeNull();
    expect(planOf({ ...base, status: 'paused' }, 'starter', NOW, rules)).toBeNull();
    expect(planOf(base, 'starter', NOW, rules)!.cancelAtPeriodEnd).toBe(false);
  });

  // AC-3.4: a cancelled plan is active until its end instant and ended AT it. The rule also drives deploy authorization, so the boundary is pinned.
  it('a cancelled plan is ending one ms before its end and ended at and after it', () => {
    const end = new Date('2026-11-20T00:00:00.000Z');
    const facts = { ...base, status: 'cancelled', cancelEffectiveAt: end.toISOString() };
    expect(planOf(facts, 'starter', new Date(end.getTime() - 1), rules)).toMatchObject({ status: 'ending', cancelAtPeriodEnd: true });
    expect(planOf(facts, 'starter', end, rules)).toBeNull();
    expect(planOf(facts, 'starter', new Date(end.getTime() + 1), rules)).toBeNull();
  });

  it('a yearly subscription prices ten months', () => {
    expect(planOf({ ...base, interval: 'year', nextRenewalAt: '2027-10-01T08:00:00.000Z' }, 'starter', NOW, rules)).toMatchObject({ interval: 'year', amountMinor: 4000, periodId: 'sub_1:2026-10-01' });
  });

  it('the period id changes after a renewal and not before', () => {
    const before = planOf(base, 'starter', NOW, rules)!;
    const sameDay = planOf(base, 'starter', new Date('2026-11-13T00:00:00.000Z'), rules)!;
    const after = planOf({ ...base, lastRenewalAt: '2026-11-12T01:00:00.000Z' }, 'starter', NOW, rules)!;
    expect(before.periodId).toBe(sameDay.periodId);
    expect(after.periodId).not.toBe(before.periodId);
  });

  it('a source with no start and no renewal anchors the period on its end (stable inside a period)', () => {
    const facts: PlanFacts = { id: 'sub_9', status: 'active', isTrial: false, nextRenewalAt: '2026-12-01T00:00:00.000Z', interval: 'month' };
    const a = planOf(facts, 'starter', NOW, rules)!;
    const b = planOf(facts, 'starter', new Date('2026-11-13T00:00:00.000Z'), rules)!;
    expect(a.periodId).toBe('sub_9:2026-12-01');
    expect(a.periodId).toBe(b.periodId);
  });
});

describe('bestPlan: the plan that counts', () => {
  it('none for no subscription or only ended ones', () => {
    expect(bestPlan([], NOW, rules)).toBeNull();
    expect(bestPlan([{ facts: { ...base, status: 'cancelled', cancelEffectiveAt: '2026-10-01T00:00:00.000Z' }, tier: 'starter' }], NOW, rules)).toBeNull();
  });

  it('a renewing plan wins over an ending one, then the newest', () => {
    const ending = { facts: { ...base, id: 'ending', startedAt: '2026-11-10T00:00:00.000Z', status: 'cancelled', cancelEffectiveAt: '2026-12-01T00:00:00.000Z' }, tier: 'pro' };
    const older = { facts: { ...base, id: 'older', startedAt: '2026-09-01T00:00:00.000Z' }, tier: 'starter' };
    const newer = { facts: { ...base, id: 'newer', startedAt: '2026-10-15T00:00:00.000Z' }, tier: 'developer' };
    expect(bestPlan([ending, older, newer], NOW, rules)!.subscriptionId).toBe('newer');
    expect(bestPlan([ending], NOW, rules)!.status).toBe('ending');
  });
});

