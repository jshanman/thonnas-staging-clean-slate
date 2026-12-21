// @intent Re-export validator helpers for other tooling and CLI usage
export {
  validateConfigFile,
  validateSecretsFile,
  validateInfraFile,
  validateAllInfraFiles,
  validatePackageFile,
  validateDbFile,
  validateEventsFile,
} from './lib/validator';
export type { ValidateAllInfraFilesOptions } from './lib/validator';
export type {
  ThonnasConfigFile,
  ThonnasSecretsFile,
  ConfigImportEntry,
  ConfigExportEntry,
  ThonnasSecretImport,
  ThonnasSecretExport,
} from './types';
export { resolveProject } from './resolution/resolution-engine';
export type {
  ResolveOptions as ResolveProjectOptions,
  ResolutionResult,
  EnvironmentResolution,
  ComponentResolution,
  ResolvedImport,
} from './resolution/resolution-engine';

// @intent Re-export template helpers for infra components to use
export {
  buildUrl,
  registerHelpers,
  createTemplateEngine,
  renderTemplate,
} from './template/helpers';
export type { EndpointDescriptor } from './template/helpers';

// @intent Re-export env-resolver for runtime env var resolution (used by dbmigrate-thonnas, etc.)
export { buildExportsMap, resolveRequiredEnv } from './resolution/env-resolver';
export type { EnvResolutionResult, ExportInfo } from './resolution/env-resolver';

// @intent Re-export generated config store and regenerate filter utilities
export { GeneratedConfigStore } from './resolution/generated-config-store';
export { parseRegenerateFilters, formatFilterHelp } from './resolution/regenerate-filter';
export type {
  GeneratorType,
  RegenerateFilter,
  RegenerateFilterType,
  RegenerateOptions,
} from './types';

