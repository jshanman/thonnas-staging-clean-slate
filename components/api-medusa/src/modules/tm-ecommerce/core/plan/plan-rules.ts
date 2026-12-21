import { majorToMinor } from '../money';

// @usecase Checkout@1.0.0
// @intent The plan tiers, offers, handles, skus and prices as RULES over a configuration the project supplies (R-3). The core holds no Thonnas tier,
// price or handle: `createPlanRules(config)` builds every function the marketplace copy kept as module constants in `plan-tiers.ts`.

export type BillingInterval = 'month' | 'year';

export interface PlanTierConfig {
  key: string;
  title: string;
  /** Monthly price in major units. */
  monthly: number;
}

export interface PlanOfferConfig {
  id: string;
  tier: string;
  /** Monthly price of the offer in major units. */
  monthly: number;
  trialDays: number;
}

export interface PlanCatalogConfig {
  /** Lower or upper case ISO 4217 code of every plan price. */
  currency: string;
  /** How many months a year is billed as (10: yearly = ten months). */
  yearMonths: number;
  trialDays: { default: number; min: number; max: number };
  /** `<handlePrefix><tier>` is the handle of the tier product, `<handlePrefix><tier>-offers` the product that holds its offers. */
  handlePrefix: string;
  /** `<skuPrefix><tier>-m|y` is the sku of a tier variant, `<skuPrefix><offer id>` the sku of an offer variant. */
  skuPrefix: string;
  tiers: readonly PlanTierConfig[];
  offers: readonly PlanOfferConfig[];
}

export class PlanConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanConfigError';
  }
}

// @intent Refuse a configuration that cannot work, at creation, not at the first request
export function assertPlanCatalogConfig(config: PlanCatalogConfig): void {
  const { trialDays } = config;
  if (!Number.isInteger(trialDays.min) || !Number.isInteger(trialDays.max) || !Number.isInteger(trialDays.default) || trialDays.min < 1 || trialDays.min > trialDays.max) {
    throw new PlanConfigError('trialDays needs whole numbers with 1 <= min <= max');
  }
  if (trialDays.default < trialDays.min || trialDays.default > trialDays.max) throw new PlanConfigError('trialDays.default must lie inside min and max');
  if (!Number.isInteger(config.yearMonths) || config.yearMonths < 1) throw new PlanConfigError('yearMonths must be a positive whole number');
  if (!/^[A-Za-z]{3}$/.test(config.currency)) throw new PlanConfigError('currency must be a three-letter ISO 4217 code');
  if (!config.handlePrefix || !config.skuPrefix) throw new PlanConfigError('handlePrefix and skuPrefix must not be empty');
  const tiers = new Set<string>();
  for (const tier of config.tiers) {
    if (!Number.isFinite(tier.monthly) || tier.monthly < 0) throw new PlanConfigError(`tier ${tier.key} needs a monthly price >= 0`);
    if (tier.key.endsWith('-offers')) throw new PlanConfigError(`tier key ${tier.key} would collide with the offers product handle`);
    if (tiers.has(tier.key)) throw new PlanConfigError(`tier ${tier.key} is listed twice`);
    tiers.add(tier.key);
  }
  const offers = new Set<string>();
  for (const offer of config.offers) {
    if (offers.has(offer.id)) throw new PlanConfigError(`offer ${offer.id} is listed twice`);
    offers.add(offer.id);
    if (!Number.isFinite(offer.monthly) || offer.monthly < 0) throw new PlanConfigError(`offer ${offer.id} needs a monthly price >= 0`);
    if (!tiers.has(offer.tier)) throw new PlanConfigError(`offer ${offer.id} names the unknown tier ${offer.tier}`);
    if (!Number.isInteger(offer.trialDays) || offer.trialDays < 0) throw new PlanConfigError(`offer ${offer.id} needs a whole number of trial days`);
  }
}

// @intent Build the plan rules of one configuration
export function createPlanRules(config: PlanCatalogConfig) {
  assertPlanCatalogConfig(config);
  const { tiers, offers, currency } = config;

  const isPlanTier = (v: unknown): v is string => tiers.some((t) => t.key === v);
  const isBillingInterval = (v: unknown): v is BillingInterval => v === 'month' || v === 'year';
  const offerById = (id: unknown): PlanOfferConfig | undefined => offers.find((o) => o.id === id);
  const offersOfTier = (tier: string): PlanOfferConfig[] => offers.filter((o) => o.tier === tier);
  const planOfferSku = (offerId: string): string => `${config.skuPrefix}${offerId}`;
  const planOfferAmountMinor = (offer: PlanOfferConfig): number => majorToMinor(offer.monthly, currency);
  const planHandle = (tier: string): string => `${config.handlePrefix}${tier}`;
  const planOffersHandle = (tier: string): string => `${config.handlePrefix}${tier}-offers`;
  const planSku = (tier: string, interval: BillingInterval): string => `${config.skuPrefix}${tier}-${interval === 'month' ? 'm' : 'y'}`;
  const planHandles = (): string[] => [...tiers.map((t) => planHandle(t.key)), ...tiers.filter((t) => offersOfTier(t.key).length > 0).map((t) => planOffersHandle(t.key))];
  const tierOfHandle = (handle: string | null | undefined): string | null => tiers.find((t) => planHandle(t.key) === handle || planOffersHandle(t.key) === handle)?.key ?? null;
  const tierTitle = (tier: string): string => tiers.find((t) => t.key === tier)?.title ?? tier;

  /** Price in major units: the monthly price, or `yearMonths` months for the year. */
  const planAmountMajor = (tier: string, interval: BillingInterval): number => {
    const monthly = tiers.find((t) => t.key === tier)?.monthly;
    if (monthly === undefined) throw new PlanConfigError(`unknown tier ${tier}`);
    return interval === 'month' ? monthly : monthly * config.yearMonths;
  };
  const planAmountMinor = (tier: string, interval: BillingInterval): number => majorToMinor(planAmountMajor(tier, interval), currency);

  /** The tier (and the offer, for an offer sku) a variant sku belongs to, or null when it is not a plan sku. */
  const planOfSku = (sku: string | null | undefined): { tier: string; interval: BillingInterval; offer?: string } | null => {
    for (const offer of offers) if (planOfferSku(offer.id) === sku) return { tier: offer.tier, interval: 'month', offer: offer.id };
    for (const tier of tiers) for (const interval of ['month', 'year'] as const) if (planSku(tier.key, interval) === sku) return { tier: tier.key, interval };
    return null;
  };

  // @intent FEAT-005 (AC-11.3): the project decides the trial length for a user and sends it; a whole number in range is used, anything else (or nothing) means the default
  const decideTrialDays = (raw: unknown): number => {
    const { min, max, default: fallback } = config.trialDays;
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max ? raw : fallback;
  };

  return {
    currency,
    trialDays: config.trialDays,
    isPlanTier,
    isBillingInterval,
    offerById,
    offersOfTier,
    planOfferSku,
    planOfferAmountMinor,
    planHandle,
    planOffersHandle,
    planSku,
    planHandles,
    tierOfHandle,
    tierTitle,
    planAmountMajor,
    planAmountMinor,
    planOfSku,
    decideTrialDays,
  };
}

export type PlanRules = ReturnType<typeof createPlanRules>;

