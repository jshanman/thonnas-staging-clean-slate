import type { DynamicModule, Provider } from '@nestjs/common';

/**
 * Default IMPL hook: `undefined` so `ThonnasMetricsModule` falls back to `thonnas-metrics.noop.ts`.
 * Component-owned stub (not installer-patch wiring); swap **import path** in `thonnas-metrics.module.ts` to vendor
 * `*.wiring.*` files that installers add or replace.
 *
 * **Installer — preferred:** In `thonnas-metrics.module.ts`, change the import path for
 * `THONNAS_METRICS_MODULE_IMPORTS_IMPL` / `THONNAS_METRICS_PROVIDERS_IMPL` from this file to **whatever vendor
 * wiring module** implements `observe.metrics.otel` (or your chosen metrics strategy). The target **must** export
 * those two symbol names with non-undefined values.
 */
// @intent Stable undefined IMPL until module import targets vendor wiring
export const THONNAS_METRICS_MODULE_IMPORTS_IMPL:
  | NonNullable<DynamicModule['imports']>
  | undefined = undefined;

export const THONNAS_METRICS_PROVIDERS_IMPL: Provider[] | undefined = undefined;

