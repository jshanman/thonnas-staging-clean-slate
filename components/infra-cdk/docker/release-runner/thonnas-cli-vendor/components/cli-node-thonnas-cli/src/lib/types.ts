/**
 * Core type definitions for Thonnas CLI
 */

import type { AiProviderManifest } from './ai-provider-host/manifest-types';

/**
 * Template for thonnas-package.json initialization
 */
export interface Template {
  name: string;
  version: string;
  description?: string;
  type?: string;
  dependencies?: Record<string, string>; // Thonnas dependencies (e.g., { "@thonnas/api-nest": "^1.0.0" })
  'dependencies-one-of'?: Record<string, string[]>; // Optional one-of dependencies
  thonnas: {
    package_type?: string;
    // Other Thonnas-specific metadata
  };
  keywords?: string[];
  license?: string;
}

/**
 * Options for init command
 */
export interface InitOptions extends GlobalOptions {
  template?: string;    // Template name or path (default: 'default')
  add?: string[];       // Packages to add to default dependencies
  only?: string[];      // Packages to replace default dependencies
  minimal?: boolean;   // Use minimal template (no dependencies)
  force?: boolean;      // Overwrite existing thonnas-package.json
  /** Non-interactive: do not prompt for default AI provider; use CLI default (AC-5.4) */
  ni?: boolean;
  /** JSON file with pre-seeded AI provider secrets (env -> component -> secret) */
  inputFile?: string;
  /** Host AI provider lib key to bootstrap at init (e.g. ai-provider-ollama). */
  aiProviderLib?: string;
  profile?: 'vibe' | 'tech';  // Prompter profile (legacy, for backwards compatibility)
  lifecycleStage?: LifecycleStage;  // Project lifecycle stage (legacy)
  /** Root domain this project owns; written to thonnas-package.json thonnas.root_domain. */
  rootDomain?: string;
}

// Component types supported by Thonnas
export type ComponentType = 
  | 'api-nest'
  | 'api-express'
  | 'api-go'
  | 'web-angular'
  | 'web-react'
  | 'web-vue'
  | 'mobile-flutter'
  | 'mobile-ios'
  | 'mobile-android'
  | string; // Allow custom component types

// Package types
export type PackageType = 'component' | 'module' | 'lib';

// Lifecycle stage for project profile
export type LifecycleStage = 'dev' | 'beta' | 'release-candidate' | 'production';

// Data migration strategy
export type DataMigrationStrategy = 'automatic' | 'manual-review' | 'conservative';

// Breaking changes policy
export type BreakingChangesPolicy = 'accept' | 'review' | 'reject';

/**
 * UseCase definition with versioned UUID
 */
export interface UseCaseDefinition {
  name: string;
  version: string;
  uuid: string;
  actions: string[];
}

/**
 * Strategy definition in hierarchical format
 */
export interface StrategyDefinition {
  strategy: string; // e.g., "auth.jwt", "storage.relational"
  version?: string;
}

/**
 * Dependencies with one-of selection
 */
export interface DependenciesOneOf {
  [group: string]: string[]; // e.g., { "storage": ["@thonnas/storage-postgres", "@thonnas/storage-mongodb"] }
}

/**
 * Main thonnas-package.json structure
 */
export interface InfraProviderScripts {
  /**
   * CLI route prefix for provider-specific flags: --<key>:name=value
   * (default: component thonnas.key when omitted)
   */
  key?: string;
  /** Shell command prefix; Thonnas appends shared and --<key>:opt=value args as `--opt value` */
  plan: string;
  apply: string;
  destroy: string;
  /** Optional federated identity assume (e.g. GitHub OIDC → cloud role) */
  identityAssume?: string;
  /** Optional artifact rollout onto an existing binding (`thonnas release`) */
  release?: string;
  /** Inverse of release; required when `release` is set */
  rollback?: string;
  /** List persisted release receipts (`thonnas release history`) */
  history?: string;
  /**
   * FEAT-010 `infra.thonnas-beacon`: create or update the one beacon of a production environment.
   * The three beacon commands are declared together or not at all.
   */
  beaconProvision?: string;
  /** Run the beacon once (support and local checks) */
  beaconTrigger?: string;
  /** Remove the beacon and everything it owns; a no-op when nothing exists */
  beaconDeprovision?: string;
}

/** FEAT-010: how a provider relates to the deployment beacon. */
export type ThonnasBeaconCapability = 'not-applicable' | { handler: string };

/** Contributed writable secret backend (`thonnas.secrets_provider`) */
export interface SecretsProviderContribution {
  id: string;
  module: string;
  export: string;
  priority: number;
}

export interface ConfigHandlerScripts {
  resolve: string;
  apply: string;
  setup: string;
  get?: string;
  reset?: string;
  backup?: string;
  restore?: string;
}

export interface ExportedAssetMetadata {
  rulesync?: string[];
  templates?: string[];
  docs?: string[];
  [assetType: string]: string | string[] | Record<string, unknown> | undefined;
}

/**
 * Extended engine requirement for doctor checks
 */
export interface DoctorEngineRequirement {
  /** Semver version requirement (only >=X.Y.Z for MVP) */
  version: string;
  /** Platform filter: 'darwin', 'linux', 'win32', '!darwin', etc. */
  platform?: string;
  /** Custom version command (default: "{engine} --version") */
  versionCmd?: string;
  /** Fix message or command */
  fix?: string;
}

/**
 * Environment variable requirement for doctor checks
 */
export interface DoctorEnvRequirement {
  /** Platform filter */
  platform?: string;
  /** Expected value (omit to just check existence) */
  value?: string;
  /** Human-readable description */
  description?: string;
  /** If true, failure is a warning, not an error */
  optional?: boolean;
  /** Fix message or command */
  fix?: string;
}

/**
 * Service/command check requirement for doctor
 */
export interface DoctorServiceRequirement {
  /** Command to execute (exit 0 = pass) */
  check: string;
  /** Platform filter */
  platform?: string;
  /** If true, failure is warning not error */
  optional?: boolean;
  /** Fix message or command */
  fix?: string;
}

/**
 * Build configuration within thonnas-package.json (thonnas.build)
 * @intent Add thonnas.build type for metadata-driven build orchestration
 */
export interface ThonnasBuild {
  /** Shell command to run (e.g., "npm run build", "go build ./...") */
  command: string;
  /** Devtools runtime: "node" | "go" | ...; maps to devtools-{runtime} container. Default: node */
  runtime?: string;
  /** Container to run build in (e.g. thonnas-api-nest). Prefer over devtools when running. */
  container?: string;
  /** Working directory in component container (default: /app). Ignored when using devtools. */
  workDir?: string;
  /** Optional declarative engine requirements (same format as doctor) */
  engines?: Record<string, { version: string; platform?: string; versionCmd?: string; fix?: string }>;
}

/**
 * Doctor configuration within thonnas-package.json
 */
export interface DoctorConfig {
  /** Platform-specific or extended engine requirements */
  engines?: Record<string, DoctorEngineRequirement>;
  /** Environment variable requirements */
  env?: Record<string, DoctorEnvRequirement>;
  /** Service/command check requirements */
  services?: Record<string, DoctorServiceRequirement>;
  /** Fix commands keyed by check name */
  fixes?: Record<string, string>;
}

/** A single `requires_strategies` entry — shorthand string or explicit purpose-qualified object. */
export type RequiresStrategyEntry = string | { purpose: string; strategy: string };

/** A `requires_strategies` entry after shorthand has been expanded. */
export interface NormalizedStrategyRequirement {
  purpose: string;
  strategy: string;
}

/**
 * A single resolved strategy-ambiguity decision in `.thonnas/strategy-mapping.json`.
 * `consumer`, `resolvedTo`, and every entry in `candidates` are instance keys
 * (`componentKey::alias`, or bare `componentKey` when unaliased) — see
 * `config/utils/component-instance.ts#buildComponentInstanceKey`. Never a bare
 * component-type name or a folder path.
 */
export interface StrategyMappingResolution {
  strategy: string;
  consumer: string;
  purpose: string;
  resolvedTo: string;
  candidates: string[];
  resolvedBy: 'user' | 'ai';
  reasoning: string;
  decidedAt: string;
}

/** Shape of `.thonnas/strategy-mapping.json`. */
export interface StrategyMappingFile {
  schemaVersion: '1';
  resolutions: StrategyMappingResolution[];
}

/** Component declaration for the Local Instance Contract; every key is optional and paths are relative to the component. */
export interface LocalInstanceDeclaration {
  /** Script reporting whether an instance name is in use: exit 0 free, 1 running for this root, 2 occupied by another root. */
  status_hook?: string;
  /** JSON file listing the host ports the component needs (used for port reservation). */
  port_manifest?: string;
  /** Rough memory footprint of one instance, in MB. */
  footprint_mb?: number;
}

export interface ThonnasPackage {
  name: string;
  version: string;
  /** npm-compatible engines (simple format: ">=X.Y.Z") */
  engines?: Record<string, string>;
  /** npm-compatible keywords for exclusion filtering */
  keywords?: string[];
  /**
   * Root-only install graph dependencies (npm-compatible).
   * Never declare dependencies under `thonnas` — install commands ignore nested forms.
   */
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>; // npm dev dependencies
  /**
   * Root-only one-of dependency groups (npm-adjacent Thonnas extension).
   * Never declare dependencies-one-of under `thonnas`.
   */
  'dependencies-one-of'?: DependenciesOneOf;
  scripts?: Record<string, string>; // npm-like scripts runners
  thonnas: {
    package_type?: PackageType;
    component_type?: ComponentType;
    lib_type?: string;
    exported_assets?: ExportedAssetMetadata;
    /** Lib only (lib_type: ai-provider): host AI provider declaration. */
    ai_provider?: AiProviderManifest;
    /** Build metadata for thonnas build orchestration */
    build?: ThonnasBuild;
    key?: string;
    use_cases?: UseCaseDefinition[];
    implements_strategies?: string[];
    /** Opt-in to the Local Instance Contract (parallel worktree isolation). See docs/local-instances.md. */
    local_instance?: LocalInstanceDeclaration;
    /**
     * Strategies this package needs another installed component/module to implement.
     * Bare string = needed once (purpose defaults to the strategy name).
     * Object form required once the same strategy repeats for this package, each with a distinct `purpose`.
     */
    requires_strategies?: RequiresStrategyEntry[];
    install_path?: string;
    module_path?: string; // Path to modules directory within component
    /** Component only: main wiring entry (e.g. app.module.ts, internal/app/modules.go) */
    wiring_file?: string;
    /** Component only: additional wiring globs relative to component root */
    wiring_globs?: string[];
    lock_files?: string[];
    size_limit_exempt_files?: string[];
    copy_files?: string[];
    patches?: {
      [componentType: string]: string; // Path to patches for each component type
    };
    infra_provider?: InfraProviderScripts;
    /** FEAT-010: `not-applicable`, or the handler module the conformance suite runs with fakes */
    beacon?: ThonnasBeaconCapability;
    secrets_provider?: SecretsProviderContribution | SecretsProviderContribution[];
    'config.thonnas.handlers'?: ConfigHandlerScripts;
    /** Doctor command configuration */
    doctor?: DoctorConfig;
    /** Post-AI-merge verify command template ({file}, {glob} placeholders). */
    ai_patch_merge_verify?: string;
  };
}

/**
 * User preferences stored in project/preferences/thonnas-cli.json
 *
 * Field classifications:
 *   mode              — user, export
 *   componentsDir     — user, export
 *   registry_url      — user, export
 *   registry_auth_token — deprecated; stored in .thonnas/.thonnasrc
 */
export interface UserPreferences {
  // Project profile
  lifecycle_stage?: LifecycleStage;
  data_migration_strategy?: DataMigrationStrategy;
  breaking_changes_policy?: BreakingChangesPolicy;

  anthropic_api_key?: string;
  openai_api_key?: string;
  ollama_base_url?: string;
  grok_api_key?: string;

  // User preferences
  prompter_type?: 'vibe' | 'tech';
  default_selections?: {
    [group: string]: string; // Default selections for dependencies-one-of
  };

  // @intent Add mode system for workspace/project command availability (AC-MODE-1.1)
  /** CLI operating mode: 'workspace' for authoring, 'project' for consuming. Default: 'project' */
  mode?: 'workspace' | 'project';

  // @intent Add configurable directory path for workspace mode (AC-MODE-1.3)
  /** Root directory for components in workspace mode. Default: './components' */
  componentsDir?: string;

  // Registry configuration
  registry_url?: string;
  /** @deprecated Stored in .thonnas/.thonnasrc; ignored by ConfigManager. */
  registry_auth_token?: string;

  /**
   * Host AI provider lib key bootstrapped by `thonnas init` (e.g. ai-provider-ollama).
   * @intent Persist selected host AI provider lib (AC-1.3)
   */
  default_ai_provider_lib?: string;

  /**
   * Non-secret provider-lib inputs collected at init, keyed by provider lib key.
   * Secrets are stored separately in gitignored .thonnas/ai-provider-secrets.json.
   * @intent Persist non-secret provider inputs (AC-1.3)
   */
  ai_provider_inputs?: Record<string, Record<string, string>>;

  /**
   * Per-operation host AI overrides (provider lib + model).
   * @intent Prefs-first resolution before lib thonnas-ai.json capability chain
   */
  ai?: {
    operations?: Partial<
      Record<
        | 'patch_merge'
        | 'patch_validation'
        | 'wiring_extraction'
        | 'module_removal'
        | 'ai_prompt',
        { provider_lib?: string; model?: string }
      >
    >;
    /** @deprecated Legacy ai-llm specs; host runtime ignores these — use ai.operations.* */
    providers?: Record<string, string>;
    /** Max AI merge retries after verify failure (default 5). */
    patch_merge_verify_max_retries?: number;
    /** Max seconds for each post-merge verify command (default 120). */
    patch_merge_verify_timeout_secs?: number;
  };

  // Other preferences
  auto_update_check?: boolean;
  telemetry_enabled?: boolean;
}

/**
 * Module metadata extracted from installed modules
 */
export interface ModuleMetadata {
  name: string;
  version: string;
  component: string;
  use_cases: UseCaseDefinition[];
  implements_strategies: string[];
}

/**
 * CLI global options
 */
export interface GlobalOptions {
  verbose?: boolean;
  debug?: boolean;
  quiet?: boolean;
  json?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  force?: boolean;
  useLocalPackages?: boolean | string; // Use local packages: true (default path) or path string
  aiProvider?: string;
  /** Resolved Thonnas project root (directory containing .thonnas or components/). Set by CLI so commands and config-thonnas use the same root as infra. */
  projectRoot?: string;
  /** Max post-AI-merge verify retries (overrides prefs/env when set). */
  patchMergeVerifyMaxRetries?: number;
  /** Post-merge verify timeout in seconds (overrides prefs/env when set). */
  patchMergeVerifyTimeoutSecs?: number;
  /** Skip Tier-4 AI validation on host merge path. */
  skipAiValidation?: boolean;
  /** Skip prerequisite install confirm during init (never runs under --ni or --json). */
  yesInstallTools?: boolean;
  /** Replace a recorded lib dest-link with a published copy (install / lib ci). */
  replaceDevLink?: boolean;
}

/**
 * Command result for consistent return values
 */
export interface CommandResult {
  success: boolean;
  message?: string;
  data?: any;
  error?: Error;
}

/**
 * Options for run command and aliases
 */
// @intent Reuse global CLI flags; default run scope is all discovered packages, --component/--module narrows to one
export interface RunCommandOptions extends GlobalOptions {
  list?: boolean;
  /** Run script from this component's thonnas-package.json (project root/components/<component>) */
  component?: string;
  /** Run script from this module's thonnas-package.json; requires --component (component/modules/<module> or thonnas.module_path) */
  module?: string;
  /** Run script from this installed lib's thonnas-package.json (.thonnas/libs/<key>) */
  lib?: string;
}

/**
 * Dev-link entry with optional subfolder path.
 * When path is set, only that subfolder is symlinked (e.g. src).
 * When worktree is true, the link targets a git worktree; worktree_path and branch are set.
 */
export interface DevLinkEntry {
  source: string;
  path?: string;
  /** When true, link uses a git worktree (one per component + target project). */
  worktree?: boolean;
  worktree_path?: string;
  branch?: string;
  /** Branch the worktree was created from (for merge-status default). Stored at dev-link time. */
  base_branch?: string;
}

/**
 * Dev-links state file (.thonnas/dev-links.json).
 * Maps component key to source path (string) or DevLinkEntry (for --path links).
 */
export interface DevLinksFile {
  schema_version: string;
  dev_links: Record<string, string | DevLinkEntry>;
}

/**
 * State for one module dev-link (thonnas module dev-link).
 * Stored in .thonnas/module-dev-links.json keyed by tm-name.
 */
export interface ModuleDevLinkEntry {
  worktree_path: string;
  branch: string;
  /** Paths relative to workspace root that were symlinked. */
  linked_paths: string[];
  /** How to restore on dev-unlink: git checkout or reinstall package. */
  restore: 'git';
}

/**
 * Module dev-links state file (.thonnas/module-dev-links.json).
 * Maps tm-name to ModuleDevLinkEntry.
 */
export interface ModuleDevLinksFile {
  schema_version: string;
  module_dev_links: Record<string, ModuleDevLinkEntry>;
}

/**
 * State for one lib dest-link (thonnas lib dest-link).
 * Stored in .thonnas/lib-dev-links.json keyed by lib install key.
 */
export interface LibDevLinkEntry {
  source: string;
  worktree_path: string;
  branch: string;
  package_root: string;
  linked_path: string;
}

/**
 * Lib dest-links state file (.thonnas/lib-dev-links.json).
 * Maps lib install key to LibDevLinkEntry.
 */
export interface LibDevLinksFile {
  schema_version: string;
  lib_dev_links: Record<string, LibDevLinkEntry>;
}


