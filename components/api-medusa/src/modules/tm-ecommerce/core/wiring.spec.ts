import { createInMemoryPlanCommerce, createNoopFeatureFlagPort, createNoopThonnasEvents, type FeatureFlagPort, type PlanCatalogPort, type PlanSubscriptionPort } from '@thonnas/contracts';
import { CORE_PORT_TOKENS, FEATURE_FLAG_PORT, PLAN_CATALOG_PORT, PLAN_SUBSCRIPTION_PORT, type CorePortToken } from './tokens';
import { MissingPortError, createTmEcommerceCore, type CorePorts, type CoreResolver } from './wiring';
import { PlanSubscriptionService } from './plan/plan-service';
import { THONNAS_LIKE_CATALOG } from './plan/plan-core.fixtures';

const commerce = createInMemoryPlanCommerce(createNoopThonnasEvents());
const flags = createNoopFeatureFlagPort();
const bound: Partial<CorePorts> = { [PLAN_CATALOG_PORT]: commerce.catalog, [PLAN_SUBSCRIPTION_PORT]: commerce.subscriptions, [FEATURE_FLAG_PORT]: flags };
const resolverOf = (ports: Partial<CorePorts>): CoreResolver => (token) => ports[token];
const config = { catalog: THONNAS_LIKE_CATALOG, trialGate: { flagKey: 'revenue_share', defaultEnabled: true } };

// L-80: the ports of the core and the doubles are the SAME contract types. This assignment fails `tsc --noEmit` if either side drifts; `@swc/jest` and
// `isolatedModules` do not type-check, so the host's test script runs `tsc --noEmit` over this file (T-11.6, Q-2).
const typed: CorePorts = { [PLAN_CATALOG_PORT]: commerce.catalog satisfies PlanCatalogPort, [PLAN_SUBSCRIPTION_PORT]: commerce.subscriptions satisfies PlanSubscriptionPort, [FEATURE_FLAG_PORT]: flags satisfies FeatureFlagPort };

describe('core wiring: ports by token, never optional', () => {
  it('has exactly the three tokens the manifest and the specs know', () => {
    expect([...CORE_PORT_TOKENS]).toEqual(['PLAN_CATALOG_PORT', 'PLAN_SUBSCRIPTION_PORT', 'FEATURE_FLAG_PORT']);
    expect(Object.keys(typed).sort()).toEqual([...CORE_PORT_TOKENS].sort());
  });

  it('resolves every token to the double it was bound to (the DI resolution test)', () => {
    const resolve = resolverOf(bound);
    expect(resolve(PLAN_CATALOG_PORT)).toBe(commerce.catalog);
    expect(resolve(PLAN_SUBSCRIPTION_PORT)).toBe(commerce.subscriptions);
    expect(resolve(FEATURE_FLAG_PORT)).toBe(flags);
  });

  it('the core is built over the bound ports and works end to end on them', async () => {
    const core = createTmEcommerceCore(resolverOf(bound), config);
    expect(core.plans).toBeInstanceOf(PlanSubscriptionService);
    expect(core.rules.planSku('pro', 'month')).toBe('plan-pro-m');
    expect(await core.plans.read('nobody')).toMatchObject({ eligible: false });
  });

  it.each(CORE_PORT_TOKENS)('refuses to start without the %s port', (token: CorePortToken) => {
    const { [token]: _dropped, ...rest } = bound;
    expect(() => createTmEcommerceCore(resolverOf(rest), config)).toThrow(MissingPortError);
    expect(() => createTmEcommerceCore(resolverOf(rest), config)).toThrow(token);
  });

  it('a bad catalog configuration stops the wiring before any request', () => {
    expect(() => createTmEcommerceCore(resolverOf(bound), { ...config, catalog: { ...THONNAS_LIKE_CATALOG, yearMonths: 0 } })).toThrow('yearMonths');
  });
});

