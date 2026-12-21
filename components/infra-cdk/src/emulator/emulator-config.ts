// @intent Decide when infra-cdk targets the AWS Emulator and build the environment for it
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type ProcessEnv = Record<string, string | undefined>;

export const EMULATOR_TARGET_VAR = 'INFRA_CDK_TARGET';
export const EMULATOR_TARGET_VALUE = 'aws-emulator';
/** The only infra-cdk env that may target the emulator: it is the only env exempt from the root-domain rule. */
export const EMULATOR_ENV = 'development';
export const EMULATOR_ACCOUNT_ID = '000000000000';
export const DEFAULT_EMULATOR_REGION = 'us-east-1';
export const ENDPOINT_ENV_FILE_VAR = 'INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE';
/** The project setting that selects the active AWS emulator (declared in thonnas-config.json, no manifest default). */
export const SELECTION_VARIABLE = 'INFRA_CDK_AWS_EMULATOR';
export const SELECTION_EMULATOR = 'infra-aws-emulator';
export const SELECTION_DEFAULT = 'infra-localstack';
/** Set in the relaunched child so the CLI relaunches itself at most once. */
export const RELAUNCH_MARKER_VAR = 'INFRA_CDK_EMULATOR_RELAUNCHED';

export class EmulatorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorConfigError';
  }
}

export interface EmulatorSettings {
  /** https URL of the emulator on the loopback interface. */
  endpoint: string;
  caBundle: string;
  credentialsFile: string;
  configFile: string;
  region: string;
  /** Installed emulator package version (INFRA_AWS_EMULATOR_VERSION); only the fidelity report needs it, so it is optional. */
  version?: string;
}

export interface EmulatorEnvPlan {
  /** Variables to set on the process (and on spawned CDK CLI children). */
  set: Record<string, string>;
  /** Variables that must be removed so no real AWS credential or profile can be used. */
  remove: string[];
}

/** Variables that could point the SDK or CDK at real AWS credentials. */
export const CREDENTIAL_VARIABLES = [
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_ROLE_ARN',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI',
] as const;

const REQUIRED_VARIABLES = [
  'INFRA_AWS_EMULATOR_HOST_ENDPOINT',
  'INFRA_AWS_EMULATOR_CA_BUNDLE',
  'INFRA_AWS_EMULATOR_CREDENTIALS_FILE',
  'INFRA_AWS_EMULATOR_CONFIG_FILE',
] as const;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

// @intent Emulator mode is opt-in: only INFRA_CDK_TARGET=aws-emulator, and only for env development
export function isEmulatorTargetRequested(env: string, processEnv: ProcessEnv): boolean {
  const requested = processEnv[EMULATOR_TARGET_VAR]?.trim();
  if (!requested) return false;
  if (requested !== EMULATOR_TARGET_VALUE) {
    throw new EmulatorConfigError(
      `${EMULATOR_TARGET_VAR}="${requested}" is not supported; the only supported value is "${EMULATOR_TARGET_VALUE}".`,
    );
  }
  if (env.trim().toLowerCase() !== EMULATOR_ENV) {
    throw new EmulatorConfigError(
      `The AWS Emulator target (${EMULATOR_TARGET_VAR}=${EMULATOR_TARGET_VALUE}) is only allowed for env "${EMULATOR_ENV}", not "${env}". ` +
        'Unset the variable, or run with --env development.',
    );
  }
  return true;
}

export type ProjectConfig = Record<string, Record<string, unknown> | undefined>;

export interface SelectionReading {
  value: string;
  source: 'environment' | 'project/config.json';
}

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * Same lookup order as infra-docker: a non-empty INFRA_CDK_AWS_EMULATOR in the environment, then
 * project/config.json (the env section, then default). No manifest default exists on purpose:
 * `config resolve` would write it into .env and shadow a project override.
 */
export function readSelection(env: string, processEnv: ProcessEnv, projectConfig?: ProjectConfig): SelectionReading | undefined {
  const fromEnv = nonEmpty(processEnv[SELECTION_VARIABLE]);
  if (fromEnv) return { value: fromEnv, source: 'environment' };
  const fromConfig = nonEmpty(projectConfig?.[env]?.[SELECTION_VARIABLE]) ?? nonEmpty(projectConfig?.default?.[SELECTION_VARIABLE]);
  return fromConfig ? { value: fromConfig, source: 'project/config.json' } : undefined;
}

// @intent Read project/config.json; a missing or unreadable file means the project sets nothing
export function loadProjectConfig(
  projectRoot: string | undefined,
  io: { exists: (p: string) => boolean; read: (p: string) => string } = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') },
): ProjectConfig | undefined {
  if (!projectRoot) return undefined;
  const file = path.join(projectRoot, 'project', 'config.json');
  try {
    return io.exists(file) ? (JSON.parse(io.read(file)) as ProjectConfig) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Feed the Phase 2 opt-in from the project's emulator selection. Only for env development: a
 * selection of infra-aws-emulator sets INFRA_CDK_TARGET=aws-emulator so the guard and relaunch
 * run. An explicit INFRA_CDK_TARGET wins and is left alone. infra-localstack or no selection
 * changes nothing, and other envs ignore the setting. Returns true when it turned emulator mode on.
 */
export function applySelectionToTarget(env: string, processEnv: ProcessEnv, projectConfig?: ProjectConfig): boolean {
  if (env.trim().toLowerCase() !== EMULATOR_ENV) return false;
  const selection = readSelection(env, processEnv, projectConfig);
  if (!selection) return false;
  if (selection.value !== SELECTION_EMULATOR && selection.value !== SELECTION_DEFAULT) {
    throw new EmulatorConfigError(
      `${SELECTION_VARIABLE}="${selection.value}" (from ${selection.source}) is not recognised by infra-cdk. ` +
        `Supported values: ${SELECTION_DEFAULT}, ${SELECTION_EMULATOR}.`,
    );
  }
  if (selection.value !== SELECTION_EMULATOR) return false;
  if (processEnv[EMULATOR_TARGET_VAR]?.trim()) return false;
  processEnv[EMULATOR_TARGET_VAR] = EMULATOR_TARGET_VALUE;
  return true;
}

/**
 * @intent True only when the AWS Emulator is the explicit target (INFRA_CDK_TARGET=aws-emulator) and the env is development.
 * Stacks that need an emulator-only form (RdsStack's plain password) read this; every deployed env gets false, so its templates do not change.
 */
export function isEmulatorWorkaroundEnabled(env: string, processEnv: ProcessEnv): boolean {
  return processEnv[EMULATOR_TARGET_VAR]?.trim() === EMULATOR_TARGET_VALUE && env.trim().toLowerCase() === EMULATOR_ENV;
}

// @intent Parse KEY=VALUE lines from an endpoint.env file, ignoring comments and blank lines
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Merge values from the file named by INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE into the environment.
 * Values already present in the environment win, so an explicit variable always overrides the file.
 */
export function loadEmulatorEnvFile(
  processEnv: ProcessEnv,
  io: { exists: (p: string) => boolean; read: (p: string) => string } = {
    exists: existsSync,
    read: (p) => readFileSync(p, 'utf8'),
  },
): ProcessEnv {
  const file = processEnv[ENDPOINT_ENV_FILE_VAR]?.trim();
  if (!file) return { ...processEnv };
  if (!io.exists(file)) {
    throw new EmulatorConfigError(
      `${ENDPOINT_ENV_FILE_VAR} points to "${file}", which does not exist. Start the emulator so it writes endpoint.env.`,
    );
  }
  const fromFile = parseEnvFile(io.read(file));
  const merged: ProcessEnv = { ...processEnv };
  for (const [key, value] of Object.entries(fromFile)) {
    if (merged[key] === undefined || merged[key] === '') merged[key] = value;
  }
  return merged;
}

// @intent Native Windows tools misread POSIX-style /c/... paths; require C:/ form (Phase 1 learning L-1)
export function assertNativePath(label: string, value: string, platform: string = process.platform): void {
  if (platform === 'win32' && /^\/[a-zA-Z]\//.test(value)) {
    throw new EmulatorConfigError(
      `${label} is "${value}", a POSIX-style path that native Windows tools cannot read. Use the C:/... form (the emulator's endpoint.env already does).`,
    );
  }
}

/**
 * Read and validate the emulator settings. Region precedence (AC-2.5): `options.region`
 * (the --region option), then AWS_REGION, then INFRA_AWS_EMULATOR_REGION, then us-east-1.
 */
export function readEmulatorSettings(
  rawEnv: ProcessEnv,
  options: { region?: string; platform?: string; io?: Parameters<typeof loadEmulatorEnvFile>[1] } = {},
): EmulatorSettings {
  const env = loadEmulatorEnvFile(rawEnv, options.io);
  const missing = REQUIRED_VARIABLES.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new EmulatorConfigError(
      `Missing emulator settings: ${missing.join(', ')}. Start the emulator and source its endpoint.env ` +
        `(set -a; . components/infra-aws-emulator/generated/runtime/endpoint.env; set +a), ` +
        `or set ${ENDPOINT_ENV_FILE_VAR} to that file.`,
    );
  }

  const endpoint = env.INFRA_AWS_EMULATOR_HOST_ENDPOINT!.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new EmulatorConfigError(`INFRA_AWS_EMULATOR_HOST_ENDPOINT "${endpoint}" is not a valid URL.`);
  }
  if (url.protocol !== 'https:') {
    throw new EmulatorConfigError(`INFRA_AWS_EMULATOR_HOST_ENDPOINT must be an https URL, got "${endpoint}".`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new EmulatorConfigError(
      `INFRA_AWS_EMULATOR_HOST_ENDPOINT must point at this machine (127.0.0.1 or localhost), got "${url.hostname}". ` +
        'Refusing to send CloudFormation and CDK calls to another host.',
    );
  }

  const caBundle = env.INFRA_AWS_EMULATOR_CA_BUNDLE!.trim();
  const credentialsFile = env.INFRA_AWS_EMULATOR_CREDENTIALS_FILE!.trim();
  const configFile = env.INFRA_AWS_EMULATOR_CONFIG_FILE!.trim();
  assertNativePath('INFRA_AWS_EMULATOR_CA_BUNDLE', caBundle, options.platform);
  assertNativePath('INFRA_AWS_EMULATOR_CREDENTIALS_FILE', credentialsFile, options.platform);
  assertNativePath('INFRA_AWS_EMULATOR_CONFIG_FILE', configFile, options.platform);

  const region =
    options.region?.trim() ||
    env.AWS_REGION?.trim() ||
    env.INFRA_AWS_EMULATOR_REGION?.trim() ||
    DEFAULT_EMULATOR_REGION;

  const version = env.INFRA_AWS_EMULATOR_VERSION?.trim();
  return { endpoint, caBundle, credentialsFile, configFile, region, ...(version ? { version } : {}) };
}

// @intent Build the variables to set and the credential variables to delete for emulator mode
export function buildEmulatorEnv(settings: EmulatorSettings): EmulatorEnvPlan {
  return {
    set: {
      AWS_ENDPOINT_URL: settings.endpoint,
      // The SDK used by infra-cdk honors NODE_EXTRA_CA_CERTS (not AWS_CA_BUNDLE alone); the AWS CLI honors AWS_CA_BUNDLE.
      AWS_CA_BUNDLE: settings.caBundle,
      NODE_EXTRA_CA_CERTS: settings.caBundle,
      AWS_SHARED_CREDENTIALS_FILE: settings.credentialsFile,
      AWS_CONFIG_FILE: settings.configFile,
      AWS_REGION: settings.region,
      AWS_DEFAULT_REGION: settings.region,
      AWS_EC2_METADATA_DISABLED: 'true',
      AWS_DISABLE_HOST_PREFIX_INJECTION: 'true',
      CDK_DISABLE_VERSION_CHECK: '1',
      CDK_DEFAULT_ACCOUNT: EMULATOR_ACCOUNT_ID,
      CDK_DEFAULT_REGION: settings.region,
    },
    remove: [...CREDENTIAL_VARIABLES],
  };
}

/** Apply the plan to an environment object and return the names (never values) of removed credential variables. */
export function applyEmulatorEnv(target: ProcessEnv, plan: EmulatorEnvPlan): string[] {
  const removed: string[] = [];
  for (const name of plan.remove) {
    if (target[name] !== undefined) {
      removed.push(name);
      delete target[name];
    }
  }
  for (const [name, value] of Object.entries(plan.set)) target[name] = value;
  return removed;
}

/**
 * Node reads NODE_EXTRA_CA_CERTS only at process start, so setting it inside a running CLI does
 * not help in-process SDK calls. The CLI relaunches itself once under the emulator environment.
 */
export function needsRelaunch(processEnv: ProcessEnv, plan: EmulatorEnvPlan): boolean {
  if (processEnv[RELAUNCH_MARKER_VAR] === '1') return false;
  return processEnv.NODE_EXTRA_CA_CERTS !== plan.set.NODE_EXTRA_CA_CERTS;
}

