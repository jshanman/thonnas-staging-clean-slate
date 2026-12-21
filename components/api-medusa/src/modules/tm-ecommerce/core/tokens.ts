// @usecase Checkout@1.0.0
// @intent The names the core resolves its ports by. A port is injected by its token and is never optional: a missing one stops the wiring (L-79).

export const PLAN_CATALOG_PORT = 'PLAN_CATALOG_PORT';
export const PLAN_SUBSCRIPTION_PORT = 'PLAN_SUBSCRIPTION_PORT';
export const FEATURE_FLAG_PORT = 'FEATURE_FLAG_PORT';

export const CORE_PORT_TOKENS = [PLAN_CATALOG_PORT, PLAN_SUBSCRIPTION_PORT, FEATURE_FLAG_PORT] as const;
export type CorePortToken = (typeof CORE_PORT_TOKENS)[number];

