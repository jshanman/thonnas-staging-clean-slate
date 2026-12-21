/**
 * The gates for a command that has no package source of its own to read the registry from (`release`, `infra apply`).
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import { PackageSourceConfigManager } from '../package-source-config';
import { monetizationGatesFor, type MonetizationGates } from './monetization-gates';

// Undefined for a local package source: nothing decides there
// @intent Get the gates for the configured remote registry
export function monetizationGatesForCommand(): MonetizationGates | undefined {
  try {
    const source = PackageSourceConfigManager.getInstance();
    return source?.isRemote() ? monetizationGatesFor({ registryUrl: source.getRegistryUrl() }) : undefined;
  } catch {
    return undefined;
  }
}

