import type { DynamicModule, Provider } from '@nestjs/common';
import { TmEventsSnsModule } from '../../../modules/tm-events-sns/tm-events-sns.module';

/**
 * tm-events-sns implements comms.events.pub-sub for this project.
 */
export const THONNAS_EVENTS_MODULE_IMPORTS_IMPL: NonNullable<DynamicModule['imports']> = [
  TmEventsSnsModule,
];

export const THONNAS_EVENTS_PROVIDERS_IMPL: Provider[] = [];
