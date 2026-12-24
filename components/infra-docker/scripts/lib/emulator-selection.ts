// @intent Pick the one local AWS emulator a project uses (infra.aws.emulator) and filter generation to it

export const EMULATOR_STRATEGY = 'infra.aws.emulator';
export const SELECTION_VARIABLE = 'INFRA_CDK_AWS_EMULATOR';
/** Existing projects keep LocalStack unless they opt in to another implementer. */
export const DEFAULT_EMULATOR = 'infra-localstack';

export type SelectionSource = 'environment' | 'project/config.json' | 'default';

export interface EmulatorSelection {
  /** Component key of the emulator whose compose service is generated. undefined: no emulator installed. */
  selected: string | undefined;
  source: SelectionSource;
  /** Component keys of every installed component that implements infra.aws.emulator. */
  candidates: string[];
}

export interface EmulatorCandidateInput {
  componentKey: string;
  strategies: string[];
}

type ProjectConfig = Record<string, Record<string, unknown> | undefined>;

const clean = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** @intent project/config.json: the env section wins over the default section; empty strings count as unset */
export function readSelectionFromProjectConfig(config: ProjectConfig | undefined, env: string): string | undefined {
  if (!config) return undefined;
  return clean(config[env]?.[SELECTION_VARIABLE]) ?? clean(config.default?.[SELECTION_VARIABLE]);
}

/** @intent Components that can serve infra.aws.emulator, from their thonnas-package.json strategies */
export function findEmulatorCandidates(components: EmulatorCandidateInput[]): string[] {
  return [...new Set(components.filter((c) => c.strategies.includes(EMULATOR_STRATEGY)).map((c) => c.componentKey))].sort();
}

/**
 * Resolve which emulator is active.
 * Order: a non-empty INFRA_CDK_AWS_EMULATOR in the environment, then project/config.json, then infra-localstack.
 * An explicit value must name an installed implementer. The default is lenient so that installing or
 * removing an emulator needs no edit: when infra-localstack is not installed and exactly one other
 * implementer is, that one is used.
 */
export function resolveEmulatorSelection(input: {
  env: string;
  processEnv: NodeJS.ProcessEnv;
  projectConfig?: ProjectConfig;
  components: EmulatorCandidateInput[];
}): EmulatorSelection {
  const candidates = findEmulatorCandidates(input.components);
  const fromEnv = clean(input.processEnv[SELECTION_VARIABLE]);
  const fromConfig = readSelectionFromProjectConfig(input.projectConfig, input.env);
  const explicit = fromEnv ?? fromConfig;
  const source: SelectionSource = fromEnv ? 'environment' : fromConfig ? 'project/config.json' : 'default';

  if (explicit) {
    if (!candidates.includes(explicit)) {
      throw new Error(
        `${SELECTION_VARIABLE}="${explicit}" (from ${source}) does not name an installed component that implements ${EMULATOR_STRATEGY}. ` +
          `Installed candidates: ${candidates.length > 0 ? candidates.join(', ') : '(none)'}. ` +
          `Set ${SELECTION_VARIABLE} to one of them, or remove the setting to use ${DEFAULT_EMULATOR}.`,
      );
    }
    return { selected: explicit, source, candidates };
  }

  if (candidates.includes(DEFAULT_EMULATOR)) return { selected: DEFAULT_EMULATOR, source: 'default', candidates };
  if (candidates.length === 1) return { selected: candidates[0], source: 'default', candidates };
  if (candidates.length === 0) return { selected: undefined, source: 'default', candidates };
  throw new Error(
    `${candidates.length} components implement ${EMULATOR_STRATEGY} (${candidates.join(', ')}) and ${DEFAULT_EMULATOR} is not one of them. ` +
      `Set ${SELECTION_VARIABLE} to the one this project should use.`,
  );
}

/**
 * @intent Compose text that still names an emulator service which is installed but not selected.
 * Such a file (for example a consumer's depends_on: infra-localstack) cannot start until the consumer is wired to the selected emulator.
 */
export function referencesInertEmulator(text: string, selection: EmulatorSelection): string[] {
  const inert = selection.candidates.filter((key) => key !== selection.selected);
  const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return inert.filter((key) => new RegExp(`(^|[^\\w-])${escape(key)}([^\\w-]|$)`, 'm').test(text));
}

/** @intent Drop the compose entries of emulators that are installed but not selected; other entries are untouched */
export function filterToSelectedEmulator<T extends { componentKey: string }>(
  entries: T[],
  selection: EmulatorSelection,
): T[] {
  const inert = new Set(selection.candidates.filter((key) => key !== selection.selected));
  return entries.filter((entry) => !inert.has(entry.componentKey));
}

/** Service names and default URLs the known emulators use inside the project network. */
export const EMULATOR_PROFILES: Record<string, { service: string; url: string }> = {
  'infra-localstack': { service: 'infra-localstack', url: 'http://infra-localstack:4566' },
  // The service consumers reach is the TLS proxy (it owns the name infra-aws-emulator); the emulator itself is infra-aws-emulator-core.
  'infra-aws-emulator': { service: 'infra-aws-emulator', url: 'https://infra-aws-emulator:9297' },
};

/**
 * @intent Compose-interpolation variables for consumers' existing ${INFRA_LOCALSTACK_ENDPOINT:-...} defaults, written to .env.emulator.
 * They are not manifest exports (export names must be unique across components), so there is no clash with infra-localstack.
 * The credentials and CA paths are for containers that mount the repository at /workspace.
 */
export function buildEmulatorCompatVariables(input: {
  selected: string | undefined;
  /** Path of the selected emulator component relative to the repository root, with forward slashes. */
  componentPath: string;
  region?: string;
}): Record<string, string> {
  if (input.selected !== 'infra-aws-emulator') return {};
  const runtime = `/workspace/${input.componentPath.replace(/^\/+|\/+$/g, '')}/generated/runtime`;
  return {
    INFRA_LOCALSTACK_ENDPOINT: EMULATOR_PROFILES['infra-aws-emulator'].url,
    INFRA_LOCALSTACK_REGION: (input.region ?? '').trim() || 'us-east-1',
    INFRA_AWS_EMULATOR_WORKSPACE_CREDENTIALS_FILE: `${runtime}/9297/emulator_credentials`,
    INFRA_AWS_EMULATOR_WORKSPACE_PROXY_CA: `${runtime}/proxy/ca.pem`,
  };
}

/**
 * @intent A copy of a consumer's compose text that names the selected emulator instead of an installed but unselected one:
 * default URLs first, then service names (depends_on keys). Longer names such as infra-localstack-data are left alone.
 * Returns undefined when nothing needs to change or an unselected emulator has no known profile (the caller warns).
 */
export function rewriteConsumerCompose(
  text: string,
  selection: EmulatorSelection,
): { text: string; unknown: string[] } | undefined {
  const selected = selection.selected ? EMULATOR_PROFILES[selection.selected] : undefined;
  const inert = referencesInertEmulator(text, selection);
  if (!selected || inert.length === 0) return inert.length > 0 ? { text, unknown: inert } : undefined;
  let out = text;
  const unknown: string[] = [];
  for (const key of inert) {
    const profile = EMULATOR_PROFILES[key];
    if (!profile) {
      unknown.push(key);
      continue;
    }
    out = out.split(profile.url).join(selected.url);
    const escaped = profile.service.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(^|[^\\w-])${escaped}(?=[^\\w-]|$)`, 'gm'), (_m, lead: string) => `${lead}${selected.service}`);
  }
  return { text: out, unknown };
}

