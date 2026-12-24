import { Global, Module } from '@nestjs/common';
import config from 'config';
import { ThonnasConfigService } from './thonnas-config.service';
import { THONNAS_CONFIG_PACKAGE } from './thonnas-config.tokens';

/**
 * Global Nest module for the Thonnas config contract (`ThonnasConfigService`).
 */
// @intent Register node-config as THONNAS_CONFIG_PACKAGE for portable config reads across modules
@Global()
@Module({
  providers: [
    {
      provide: THONNAS_CONFIG_PACKAGE,
      useValue: config,
    },
    ThonnasConfigService,
  ],
  exports: [ThonnasConfigService],
})
export class ThonnasConfigModule {}

