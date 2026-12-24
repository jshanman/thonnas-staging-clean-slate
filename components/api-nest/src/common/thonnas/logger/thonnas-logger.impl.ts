/**
 * Default **IMPL** wiring for `ThonnasLoggerModule`.
 * Re-exports Nest `Logger` bridge for `observe.logging.structured`.
 *
 * **Installers:** replace this file’s exports with noop or vendor `*.wiring.*` (same symbol names as `thonnas-logger.noop.ts`).
 */
// @intent Ship NestThonnasLoggerAdapter as default ThonnasLogger implementation
export {
  THONNAS_LOGGER_MODULE_IMPORTS_IMPL,
  THONNAS_LOGGER_PROVIDERS_IMPL,
} from './thonnas-logger.wiring.nest';

