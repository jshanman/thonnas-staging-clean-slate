/**
 * Environment Type Enum
 */
export enum EnvironmentType {
  Local = 'local',
  Development = 'development',
  Beta = 'beta',
  Production = 'production'
}

/**
 * Core Environment Configuration Interface
 * 
 * Contains only core application configuration.
 * Does NOT include module-specific config (API URLs, timeouts, etc.)
 * Module-specific config types are merged via generated ModuleConfigTypes.
 */
export interface CoreEnvironment {
  // Environment identification
  type: EnvironmentType;
  name: string;
  production: boolean;
  
  // Version
  version: string;
  
  // Feature Flags
  enableDebugTools: boolean;
  enableMockData: boolean;
  enableAnalytics: boolean;
  enableErrorReporting: boolean;
  
  // Logging
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

/**
 * Complete Environment Configuration
 * 
 * Combines core configuration with module-specific configurations.
 * Module types are imported from generated module-configs.types.ts
 * to maintain complete module isolation.
 */
import type { ModuleConfigTypes } from './module-configs.types';
export type Environment = CoreEnvironment & ModuleConfigTypes;


