/**
 * Shared matcher for plan/apply/destroy infra provider strategy ids.
 */

// @intent Match two-segment infra.{tool} plan/apply providers only
export function isInfraProviderStrategy(strategy: string): boolean {
  const parts = strategy.split('.');
  return parts.length === 2 && parts[0] === 'infra';
}

