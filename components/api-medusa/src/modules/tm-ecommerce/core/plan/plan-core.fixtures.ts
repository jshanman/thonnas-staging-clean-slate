import type { PlanCatalogConfig } from './plan-rules';

// @intent A catalog configuration for the specs: the marketplace's three tiers and four developer offers, written here as DATA the project would supply.
// This is a spec fixture, not core data: nothing in `core/` outside `*.fixtures.ts` and specs names a tier.

export const THONNAS_LIKE_CATALOG: PlanCatalogConfig = {
  currency: 'usd',
  yearMonths: 10,
  trialDays: { default: 90, min: 1, max: 365 },
  handlePrefix: 'thonnas-plan-',
  skuPrefix: 'plan-',
  tiers: [
    { key: 'starter', title: 'Thonnas Starter', monthly: 4 },
    { key: 'developer', title: 'Thonnas Developer', monthly: 20 },
    { key: 'pro', title: 'Thonnas Pro', monthly: 60 },
  ],
  offers: [
    { id: 'developer-10-30', tier: 'developer', monthly: 10, trialDays: 30 },
    { id: 'developer-10-60', tier: 'developer', monthly: 10, trialDays: 60 },
    { id: 'developer-15-30', tier: 'developer', monthly: 15, trialDays: 30 },
    { id: 'developer-15-60', tier: 'developer', monthly: 15, trialDays: 60 },
  ],
};

