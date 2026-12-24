import type { FeatureFlagPort, PlanCatalogPort, PlanSubscriptionPort } from '@thonnas/contracts';
import { PlanSubscriptionService } from './plan/plan-service';
import { createPlanRules, type PlanCatalogConfig } from './plan/plan-rules';
import { createTrialGate, type TrialGateConfig } from './plan/trial-gate';
import { FEATURE_FLAG_PORT, PLAN_CATALOG_PORT, PLAN_SUBSCRIPTION_PORT, type CorePortToken } from './tokens';

// @usecase Checkout@1.0.0
// @intent Build the core from a resolver (any container: `resolve(token)`), a catalog configuration and the trial gate configuration. The host project supplies
// all three; the core names no container, no engine and no project data.

export interface CorePorts {
  [PLAN_CATALOG_PORT]: PlanCatalogPort;
  [PLAN_SUBSCRIPTION_PORT]: PlanSubscriptionPort;
  [FEATURE_FLAG_PORT]: FeatureFlagPort;
}

export type CoreResolver = <T extends CorePortToken>(token: T) => CorePorts[T] | undefined;

export class MissingPortError extends Error {
  constructor(readonly token: string) {
    super(`The core needs the port ${token} and the container has none`);
    this.name = 'MissingPortError';
  }
}

export interface CoreConfig {
  catalog: PlanCatalogConfig;
  trialGate: TrialGateConfig;
  now?: () => Date;
}

export function createTmEcommerceCore(resolve: CoreResolver, config: CoreConfig) {
  const need = <T extends CorePortToken>(token: T): CorePorts[T] => {
    const port = resolve(token);
    if (port === undefined || port === null) throw new MissingPortError(token);
    return port;
  };
  const rules = createPlanRules(config.catalog);
  const plans = new PlanSubscriptionService({
    catalog: need(PLAN_CATALOG_PORT),
    subscriptions: need(PLAN_SUBSCRIPTION_PORT),
    rules,
    trialGate: createTrialGate(need(FEATURE_FLAG_PORT), config.trialGate),
    now: config.now,
  });
  return { rules, plans };
}

export type TmEcommerceCore = ReturnType<typeof createTmEcommerceCore>;

