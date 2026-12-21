import { Module } from '@nestjs/common';
import { ThonnasConfigModule } from './config/thonnas-config.module';
import { ThonnasEmailModule } from './email/thonnas-email.module';
import { ThonnasEventsModule } from './events/thonnas-events.module';
import { ThonnasLoggerModule } from './logger/thonnas-logger.module';
import { ThonnasMetricsModule } from './metrics/thonnas-metrics.module';
import { ThonnasSearchModule } from './search/thonnas-search.module';

/**
 * Aggregates Thonnas portable contract modules (`common/thonnas/{subject}`).
 * Each subject module is `@Global()`; implementation via noop/impl + optional `*.wiring.*` IMPL import path.
 *
 * **Health:** `ThonnasHealthModule` lives in `common/thonnas/health/` but is imported from **`AppModule` after `MikroOrmModule`**
 * because `HealthService` injects `MikroORM`.
 */
// @intent Single CommonModule import pulls every Thonnas contract binding
@Module({
  imports: [
    ThonnasConfigModule,
    ThonnasMetricsModule,
    ThonnasSearchModule,
    ThonnasEventsModule,
    ThonnasLoggerModule,
    ThonnasEmailModule,
  ],
})
export class ThonnasContractsModule {}

