import { Global, Module } from '@nestjs/common';
import { THONNAS_CONTRACTS_METRICS_IMPL } from '../thonnas-contracts.tokens';
import {
  THONNAS_METRICS_MODULE_IMPORTS_NOOP,
  THONNAS_METRICS_PROVIDERS_NOOP,
} from './thonnas-metrics.noop';
// Installer: swap IMPL import path to vendor *.wiring.* (same export names) — see `thonnas-metrics.impl.ts`.
import {
  THONNAS_METRICS_MODULE_IMPORTS_IMPL,
  THONNAS_METRICS_PROVIDERS_IMPL,
} from './thonnas-metrics.impl';

const resolvedMetricsImports =
  THONNAS_METRICS_MODULE_IMPORTS_IMPL ?? THONNAS_METRICS_MODULE_IMPORTS_NOOP;
const resolvedMetricsProviders =
  THONNAS_METRICS_PROVIDERS_IMPL ?? THONNAS_METRICS_PROVIDERS_NOOP;

/**
 * Nest module for `THONNAS_CONTRACTS_METRICS_IMPL`. Noop unless IMPL import path targets vendor wiring
 * (e.g. `observe.metrics.otel`; SigNoz is one reference impl — see `thonnas-metrics.impl.ts`).
 */
// @intent Resolve metrics wiring via IMPL path or undefined fallback from thonnas-metrics.impl
@Global()
@Module({
  imports: [...resolvedMetricsImports],
  providers: [...resolvedMetricsProviders],
  exports: [THONNAS_CONTRACTS_METRICS_IMPL],
})
export class ThonnasMetricsModule {}

