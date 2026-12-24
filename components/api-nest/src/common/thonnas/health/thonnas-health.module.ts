import { Global, Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { NestThonnasHealthAdapter } from './nest-thonnas-health.adapter';

/**
 * Thonnas health: portable **`NestThonnasHealthAdapter`** (global) plus **`/api/v1/health`** (`HealthController` / `HealthService`).
 *
 * **Import in `AppModule` only after `MikroOrmModule.forRootAsync`** — `HealthService` injects `MikroORM` for the database probe.
 * (Not listed under `ThonnasContractsModule` to preserve that order.)
 */
// @intent Single module for Thonnas health contract + HTTP surface; @Global exports adapter for tm-* modules
@Global()
@Module({
  providers: [NestThonnasHealthAdapter, HealthService],
  controllers: [HealthController],
  exports: [NestThonnasHealthAdapter],
})
export class ThonnasHealthModule {}

