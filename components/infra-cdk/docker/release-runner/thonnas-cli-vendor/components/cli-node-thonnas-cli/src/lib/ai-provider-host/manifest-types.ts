/**
 * Host AI Provider — manifest types
 *
 * Type definitions for the `thonnas.ai_provider` block declared by an
 * `lib_type: "ai-provider"` lib package. These describe what the CLI reads from
 * a provider lib's manifest; they intentionally contain no provider-specific
 * knowledge so the CLI stays provider-agnostic.
 */

// @intent Declare the rules-ingestion formats a provider backend can support
export type AiRulesFormat = 'cursor' | 'agentsmd' | 'claudemd' | 'prompt-prefix';

/**
 * A single declarative input a provider lib requires at `thonnas init`.
 * Collected by init (env > --input > prompt), never by the config subsystem.
 */
export interface AiProviderInputSpec {
  /** Canonical input name. */
  name: string;
  /** Environment variable that satisfies this input, if any. */
  env_alias?: string;
  /** true → stored in gitignored .thonnas env; false → may persist to committed prefs. */
  secret: boolean;
  /** Interactive prompt text. */
  prompt: string;
  /** Optional regex (source) the value must match. */
  validation?: string;
  /** Optional default value (skips prompt under --ni). */
  default?: string;
  /** When false, unresolved inputs are skipped (default true). */
  required?: boolean;
}

/**
 * A selectable authentication path at init (host-prompted; provider-declared).
 * Use `input` for API-key style secrets and/or `login_command` for interactive CLI login.
 */
export interface AiAuthMethodSpec {
  /** Stable id (e.g. api_key, cli_login); also accepted via --input auth_method. */
  id: string;
  /** Label shown in the interactive list. */
  label: string;
  /** Optional longer description shown beside the label. */
  description?: string;
  /** Name of an entry in `inputs[]` to collect when this method is chosen. */
  input?: string;
  /** Argv for interactive login (stdio inherited), e.g. ["cursor-agent", "login"]. */
  login_command?: string[];
}

/** External vendor tooling required before the provider can run. */
export type AiPrerequisiteKind = 'path_command' | 'http_service';

export interface AiProviderPrerequisiteInstallSpec {
  shell: string;
  script: string;
}

/**
 * Declarative prerequisite for vendor CLI or HTTP daemon.
 * All vendor-specific URLs/commands belong here (not in the CLI host).
 */
export interface AiProviderPrerequisiteSpec {
  kind: AiPrerequisiteKind;
  /** Binary probed for path_command (e.g. cursor-agent, claude). */
  command?: string;
  /** Default base URL for http_service when env override is unset. */
  service_url?: string;
  /** Env var that overrides service_url for http_service probes. */
  service_url_env?: string;
  /** When true, host may offer automated install (Phase 2+). */
  auto_install: boolean;
  docs_url: string;
  /** Lines printed when prerequisite check fails. */
  setup_instructions: string[];
  /** Phase 2: platform install scripts (not executed in Phase 1). */
  install?: Partial<
    Record<'darwin' | 'linux' | 'win32', AiProviderPrerequisiteInstallSpec>
  >;
}

/** Optional availability-probe declaration. */
export interface AiProviderAvailabilitySpec {
  /** Entry module exposing isAvailable(); defaults to runtime_entry. */
  entry?: string;
}

/**
 * The `thonnas.ai_provider` manifest block.
 */
export interface AiProviderManifest {
  /** Human-friendly name shown in selection lists. */
  display_name?: string;
  /** Default model used when none is resolved via strategy/flags. */
  default_model: string;
  /** How the backend ingests project AI rules. */
  rules_format: AiRulesFormat;
  /** Node module (relative to lib root) dynamic-imported for the runtime API. */
  runtime_entry: string;
  /** Script/entry (relative to lib root) spawned during `thonnas init`. */
  init_hook?: string;
  /**
   * Optional entry (relative to lib root) that proves the provider can answer with
   * the credentials in use, for example a one-word prompt. It gets the same context
   * as `init_hook` and must fail with a message containing "Authentication required"
   * when the provider rejects the credentials. Omit it and the host verifies nothing.
   */
  verify_hook?: string;
  /** Availability probe declaration. */
  availability?: AiProviderAvailabilitySpec;
  /** Declarative inputs collected at init. */
  inputs?: AiProviderInputSpec[];
  /**
   * Optional auth paths (API key vs CLI login). When set, the host prompts for a
   * method (or reads auth_method from --input / THONNAS_AI_AUTH_METHOD) before
   * resolving inputs and running the init hook.
   */
  auth_methods?: AiAuthMethodSpec[];
  /**
   * How the host can tell that the provider is already authenticated (FEAT-020).
   * `init_hook`: the lib's init hook fails when the provider is not signed in, so
   * a hook that passes with no key means "already signed in" and the host asks
   * nothing. Omit it when the hook only checks that the tool is installed.
   */
  auth_probe?: 'init_hook';
  /** Vendor CLI or service required before the provider is usable. */
  prerequisite?: AiProviderPrerequisiteSpec;
}

