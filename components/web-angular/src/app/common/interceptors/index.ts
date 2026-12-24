/**
 * Common Interceptors Barrel Export
 * 
 * Exports interceptors and ensures initializers are included in the build.
 * Initializers use providedIn: 'root' and auto-register during Angular bootstrap.
 */

// Interceptors
export { errorInterceptor } from './error.interceptor';
export { loadingInterceptor } from './loading.interceptor';
export {
  ModuleHttpInterceptorRegistryService,
  moduleHttpInterceptorBridge
} from './module-http-interceptor-registry';

// Ensure initializers are included in build (they auto-register via providedIn: 'root')
// Import them here so TypeScript doesn't tree-shake them out
import './common-error-handler.initializer';


