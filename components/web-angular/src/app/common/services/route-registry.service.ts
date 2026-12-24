import { Injectable } from '@angular/core';
import { Route, Routes } from '@angular/router';

/**
 * Module route registration configuration
 */
export interface ModuleRouteConfig {
  /**
   * Unique module identifier (e.g., 'auth', 'users', 'mqtt')
   */
  moduleId: string;
  
  /**
   * Route definitions for this module
   */
  routes: Routes;
  
  /**
   * Priority for route ordering (lower = higher priority)
   * Default: 100
   * 
   * Recommended priorities:
   * - 1-10: Core application routes (pages, error handlers)
   * - 11-50: Authentication and security routes
   * - 51-100: Business feature modules
   * - 101+: Admin, settings, other low-priority routes
   * - Catch-all routes should have highest number
   */
  priority?: number;
}

// @intent Configure fallback route collection without naming modules.
export interface RouteCollectionOptions {
  defaultRoutes?: Routes;
  catchAllRoute?: Route;
}

/**
 * Central route registry service for module-agnostic routing
 * 
 * Modules self-register their routes via constructor injection.
 * Routes are collected at app bootstrap and provided to Angular Router.
 * 
 * Uses a static singleton pattern to ensure the same instance is accessed
 * both during module initialization and route collection.
 * 
 * @example Module Route Initializer
 * ```typescript
 * @Injectable({ providedIn: 'root' })
 * export class AuthRouteInitializer {
 *   constructor(registry: RouteRegistryService) {
 *     registry.registerRoutes({
 *       moduleId: 'auth',
 *       priority: 20,
 *       routes: [...]
 *     });
 *   }
 * }
 * ```
 * 
 * @example Collecting Routes in app.routes.ts
 * ```typescript
 * import { collectModuleRoutes } from './common/services';
 * 
 * export const routes: Routes = collectModuleRoutes();
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class RouteRegistryService {
  static readonly SHELL_PRIORITY = 1;
  static readonly CATCH_ALL_PRIORITY = 999;

  // Static singleton instance for access outside DI
  private static instance: RouteRegistryService;
  
  private readonly registeredModules = new Map<string, ModuleRouteConfig>();
  private isFinalized = false;
  private debugEnabled = false;

  constructor() {
    // Store singleton instance for access by collectModuleRoutes()
    RouteRegistryService.instance = this;
  }

  /**
   * Get the singleton instance
   * Used by collectModuleRoutes() to access registered routes
   */
  static getInstance(): RouteRegistryService {
    if (!RouteRegistryService.instance) {
      // Create instance if it doesn't exist yet
      // This can happen if collectModuleRoutes() is called before Angular DI
      RouteRegistryService.instance = new RouteRegistryService();
    }
    return RouteRegistryService.instance;
  }

  /**
   * Register routes for a module
   * 
   * @param config - Module route configuration
   * @throws Error if routes already finalized or module already registered
   */
  registerRoutes(config: ModuleRouteConfig): void {
    if (this.isFinalized) {
      console.warn(
        `[RouteRegistry] Cannot register routes for module '${config.moduleId}': ` +
        `routes already finalized. Module may not have been imported in app.config.ts.`
      );
      return;
    }

    if (this.registeredModules.has(config.moduleId)) {
      console.warn(
        `[RouteRegistry] Module '${config.moduleId}' already registered. ` +
        `Skipping duplicate registration.`
      );
      return;
    }

    const moduleConfig: ModuleRouteConfig = {
      ...config,
      priority: config.priority ?? 100
    };

    this.registeredModules.set(config.moduleId, moduleConfig);
    
    this.debugLog(
      `[RouteRegistry] Registered module '${config.moduleId}' ` +
      `(priority: ${moduleConfig.priority}, routes: ${config.routes.length})`
    );
  }

  /**
   * Get all registered routes, sorted by priority
   * Marks routes as finalized (no more registrations allowed)
   * 
   * @returns All registered routes sorted by priority
   */
  // @intent Return registered routes with optional shell fallback routes.
  getRoutes(options: RouteCollectionOptions = {}): Routes {
    if (!this.isFinalized) {
      this.isFinalized = true;
      this.debugLog(
        `[RouteRegistry] Finalizing routes. Total modules: ${this.registeredModules.size}`
      );
    }

    // Sort modules by priority (lower number = higher priority)
    const sortedModules = Array.from(this.registeredModules.values())
      .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));

    // Flatten all module routes into single array
    const allRoutes = sortedModules.reduce((acc, module) => {
      this.debugLog(
        `[RouteRegistry]   - ${module.moduleId}: ${module.routes.length} route(s) ` +
        `(priority: ${module.priority})`
      );
      return [...acc, ...module.routes];
    }, [] as Routes);

    const routesWithDefaults = this.withDefaultRoutes(allRoutes, options);

    this.debugLog(`[RouteRegistry] Total routes registered: ${routesWithDefaults.length}`);
    
    return routesWithDefaults;
  }

  /**
   * Get registration status for debugging
   */
  getRegistrationStatus(): {
    isFinalized: boolean;
    moduleCount: number;
    modules: Array<{ moduleId: string; routeCount: number; priority: number }>;
  } {
    return {
      isFinalized: this.isFinalized,
      moduleCount: this.registeredModules.size,
      modules: Array.from(this.registeredModules.values()).map(m => ({
        moduleId: m.moduleId,
        routeCount: m.routes.length,
        priority: m.priority ?? 100
      }))
    };
  }

  // @intent Toggle route-registry debug logging for diagnostics.
  setDebugEnabled(enabled: boolean): void {
    this.debugEnabled = enabled;
  }

  // @intent Reset route registrations between isolated bootstrap specs.
  clearForTests(): void {
    this.registeredModules.clear();
    this.isFinalized = false;
    this.debugEnabled = false;
  }

  // @intent Recreate the singleton registry for deterministic test setup.
  static resetForTests(): RouteRegistryService {
    RouteRegistryService.instance = new RouteRegistryService();
    return RouteRegistryService.instance;
  }

  // @intent Keep normal route registration quiet unless debug logging is enabled.
  private debugLog(message: string): void {
    if (this.debugEnabled) {
      console.log(message);
    }
  }

  // @intent Append shell defaults only when modules do not provide them.
  private withDefaultRoutes(routes: Routes, options: RouteCollectionOptions): Routes {
    const nextRoutes = [...routes];

    if (options.defaultRoutes?.length && !nextRoutes.some((route) => route.path === '')) {
      nextRoutes.unshift(...options.defaultRoutes);
    }

    if (options.catchAllRoute && !nextRoutes.some((route) => route.path === '**')) {
      nextRoutes.push(options.catchAllRoute);
    }

    return nextRoutes;
  }
}

/**
 * Collect all registered routes from modules
 * Call this in app.routes.ts to get the final route configuration
 * 
 * Accesses the singleton RouteRegistryService instance to get routes
 * registered by module initializers.
 * 
 * @example
 * ```typescript
 * import { collectModuleRoutes } from './common/services';
 * 
 * export const routes: Routes = collectModuleRoutes();
 * ```
 */
// @intent Collect module routes through the singleton registry.
export function collectModuleRoutes(options: RouteCollectionOptions = {}): Routes {
  // Get the singleton instance that modules register with
  const registry = RouteRegistryService.getInstance();
  
  // If no routes registered yet, it means modules haven't initialized
  // This can happen if app.config.ts doesn't import module indexes
  const status = registry.getRegistrationStatus();
  if (status.moduleCount === 0) {
    console.warn(
      '[RouteRegistry] No modules registered yet. ' +
      'Make sure to import module indexes in app.config.ts to trigger route registration.'
    );
  }
  
  return registry.getRoutes(options);
}


