export { StateService } from './state.service';
export { ConfigService } from './config.service';
export { RouteRegistryService, collectModuleRoutes, type ModuleRouteConfig, type RouteCollectionOptions } from './route-registry.service';
export {
  ModuleErrorHandlerBridge,
  ModuleErrorHandlerRegistryService,
  type ModuleErrorHandlerConfig
} from './module-error-handler-registry.service';
export {
  ModuleGlobalOutletRegistryService,
  provideModuleGlobalOutlets,
  type ModuleGlobalOutletConfig
} from './module-global-outlet-registry.service';
export {
  ModuleHttpErrorRegistryService,
  type ModuleHttpErrorNotificationSink,
  type ModuleHttpErrorReporter
} from './module-http-error-registry.service';


