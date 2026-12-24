import { PlanConfigError, createPlanRules, type PlanCatalogConfig } from './plan-rules';
import { THONNAS_LIKE_CATALOG } from './plan-core.fixtures';
import { currencyExponent, majorToMinor } from '../money';

const rules = createPlanRules(THONNAS_LIKE_CATALOG);

describe('plan rules over a configuration (R-3)', () => {
  it('names, skus and prices come from the configuration', () => {
    expect(rules.planHandles()).toEqual(['thonnas-plan-starter', 'thonnas-plan-developer', 'thonnas-plan-pro', 'thonnas-plan-developer-offers']);
    expect(rules.tierOfHandle('thonnas-plan-pro')).toBe('pro');
    expect(rules.tierOfHandle('thonnas-plan-developer-offers')).toBe('developer');
    expect(rules.tierOfHandle('tm-pro-monthly')).toBeNull();
    expect(rules.planSku('starter', 'month')).toBe('plan-starter-m');
    expect(rules.planSku('pro', 'year')).toBe('plan-pro-y');
    expect([rules.planAmountMinor('starter', 'month'), rules.planAmountMinor('starter', 'year'), rules.planAmountMinor('pro', 'month')]).toEqual([400, 4000, 6000]);
    expect(rules.tierTitle('pro')).toBe('Thonnas Pro');
  });

  it('a different configuration gives different names (the rules hold no tier of their own)', () => {
    const other = createPlanRules({ ...THONNAS_LIKE_CATALOG, handlePrefix: 'acme-', skuPrefix: 'a-', yearMonths: 12, tiers: [{ key: 'solo', title: 'Solo', monthly: 5 }], offers: [] });
    expect(other.planHandles()).toEqual(['acme-solo']);
    expect(other.planSku('solo', 'year')).toBe('a-solo-y');
    expect(other.planAmountMinor('solo', 'year')).toBe(6000);
    expect(other.isPlanTier('starter')).toBe(false);
  });

  it('offers: four on the developer tier, each with its own sku and price, ids checked', () => {
    expect(rules.offersOfTier('developer')).toHaveLength(4);
    expect(rules.offersOfTier('starter')).toHaveLength(0);
    expect(THONNAS_LIKE_CATALOG.offers.map((o) => rules.planOfferSku(o.id))).toEqual(['plan-developer-10-30', 'plan-developer-10-60', 'plan-developer-15-30', 'plan-developer-15-60']);
    expect(THONNAS_LIKE_CATALOG.offers.map(rules.planOfferAmountMinor)).toEqual([1000, 1000, 1500, 1500]);
    expect(rules.offerById('developer-10-60')?.trialDays).toBe(60);
    for (const bad of ['developer-99-9', 'plan-developer-10-30', '', null, undefined, 5]) expect(rules.offerById(bad)).toBeUndefined();
  });

  it('a sku maps back to its tier, interval and offer', () => {
    expect(rules.planOfSku('plan-pro-y')).toEqual({ tier: 'pro', interval: 'year' });
    expect(rules.planOfSku('plan-developer-15-60')).toEqual({ tier: 'developer', interval: 'month', offer: 'developer-15-60' });
    expect(rules.planOfSku('mug')).toBeNull();
    expect(rules.planOfSku(undefined)).toBeNull();
  });

  describe('decideTrialDays', () => {
    it('uses a whole number from the minimum to the maximum', () => {
      expect([rules.decideTrialDays(30), rules.decideTrialDays(1), rules.decideTrialDays(365)]).toEqual([30, 1, 365]);
    });
    it('anything else is the default', () => {
      for (const bad of [undefined, null, 0, -1, 366, 1.5, NaN, '30', {}, true]) expect(rules.decideTrialDays(bad)).toBe(90);
    });
    it('the bounds are the configuration, not a constant', () => {
      const short = createPlanRules({ ...THONNAS_LIKE_CATALOG, trialDays: { default: 7, min: 3, max: 14 } });
      expect([short.decideTrialDays(2), short.decideTrialDays(14), short.decideTrialDays(15), short.decideTrialDays(undefined)]).toEqual([7, 14, 7, 7]);
    });
  });

  describe('a configuration that cannot work is refused when the rules are built', () => {
    const bad = (change: (c: PlanCatalogConfig) => PlanCatalogConfig) => () => createPlanRules(change(THONNAS_LIKE_CATALOG));
    it.each([
      ['an offer of an unknown tier', bad((c) => ({ ...c, offers: [{ id: 'x', tier: 'nope', monthly: 1, trialDays: 1 }] }))],
      ['a duplicate tier', bad((c) => ({ ...c, tiers: [...c.tiers, c.tiers[0]] }))],
      ['a duplicate offer', bad((c) => ({ ...c, offers: [...c.offers, c.offers[0]] }))],
      ['a default outside the trial bounds', bad((c) => ({ ...c, trialDays: { default: 400, min: 1, max: 365 } }))],
      ['min above max', bad((c) => ({ ...c, trialDays: { default: 5, min: 9, max: 3 } }))],
      ['a year of zero months', bad((c) => ({ ...c, yearMonths: 0 }))],
      ['a currency that is not three letters', bad((c) => ({ ...c, currency: 'dollars' }))],
      ['an empty handle prefix', bad((c) => ({ ...c, handlePrefix: '' }))],
      ['a negative tier price', bad((c) => ({ ...c, tiers: [{ key: 'x', title: 'X', monthly: -1 }] }))],
      ['a non-finite offer price', bad((c) => ({ ...c, offers: [{ ...c.offers[0], monthly: NaN }] }))],
      ['a tier key that collides with the offers handle', bad((c) => ({ ...c, tiers: [...c.tiers, { key: 'developer-offers', title: 'x', monthly: 1 }] }))],
    ])('%s', (_name, build) => {
      expect(build).toThrow(PlanConfigError);
    });
  });
});

describe('money', () => {
  it('uses the exponent of the currency', () => {
    expect(currencyExponent('usd')).toBe(2);
    expect(currencyExponent('JPY')).toBe(0);
    expect(majorToMinor(12.34, 'usd')).toBe(1234);
    expect(majorToMinor(500, 'JPY')).toBe(500);
    expect(currencyExponent('not-a-code')).toBe(2);
  });
});

