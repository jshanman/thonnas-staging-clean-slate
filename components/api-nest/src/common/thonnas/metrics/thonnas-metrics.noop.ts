import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_METRICS_IMPL } from '../thonnas-contracts.tokens';
import { NoopMetricsThonnasAdapter } from './noop-metrics-thonnas.adapter';

/**
 * Default (bare component) noop metrics — portable `ThonnasMetrics` binding, no `observe.metrics.otel` backend.
 * Component-owned constants (not an installer patch target). Vendor integrations use `*.wiring.*` modules.
 *
 * **Thonnas strategies:** See `components/architecture-thonnas/spec/strategies/` (`observe.metrics.portable` /
 * `observe.metrics.otel`).
 *
 * **Installer:** Point `thonnas-metrics.module.ts` IMPL imports at vendor wiring. Alternate: re-export from
 * `thonnas-metrics.impl.ts`.
 *
 * One metrics backend per component: only one IMPL import path should resolve to real wiring.
 */
// @intent Default noop ThonnasMetrics; installers patch vendor *.wiring.* paths + module, not this file
export const THONNAS_METRICS_MODULE_IMPORTS_NOOP: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_METRICS_PROVIDERS_NOOP: Provider[] = [
  NoopMetricsThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_METRICS_IMPL,
    useExisting: NoopMetricsThonnasAdapter,
  },
];

