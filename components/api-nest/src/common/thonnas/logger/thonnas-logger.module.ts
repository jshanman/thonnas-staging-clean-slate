import { Global, Module } from '@nestjs/common';
import { WinstonModule } from 'nest-winston';
import { THONNAS_CONTRACTS_LOGGER_IMPL } from '../thonnas-contracts.tokens';
import { winstonModuleConfig } from './logger.config';
import {
  THONNAS_LOGGER_MODULE_IMPORTS_NOOP,
  THONNAS_LOGGER_PROVIDERS_NOOP,
} from './thonnas-logger.noop';
import {
  THONNAS_LOGGER_MODULE_IMPORTS_IMPL,
  THONNAS_LOGGER_PROVIDERS_IMPL,
} from './thonnas-logger.impl';

const resolvedLoggerImports =
  THONNAS_LOGGER_MODULE_IMPORTS_IMPL ?? THONNAS_LOGGER_MODULE_IMPORTS_NOOP;
const resolvedLoggerProviders =
  THONNAS_LOGGER_PROVIDERS_IMPL ?? THONNAS_LOGGER_PROVIDERS_NOOP;

/**
 * Thonnas logger: `THONNAS_CONTRACTS_LOGGER_IMPL` + global **Winston** (transports: console default, file, extensible).
 */
// @intent Single module for ThonnasLogger contract and Nest/Winston application logging
@Global()
@Module({
  imports: [WinstonModule.forRootAsync(winstonModuleConfig), ...resolvedLoggerImports],
  providers: [...resolvedLoggerProviders],
  exports: [WinstonModule, THONNAS_CONTRACTS_LOGGER_IMPL],
})
export class ThonnasLoggerModule {}

