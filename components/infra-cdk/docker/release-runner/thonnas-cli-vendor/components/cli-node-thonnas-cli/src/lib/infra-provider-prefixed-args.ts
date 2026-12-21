/**
 * @intent Parse npm-style infra args --<provider-key>:<name>=<value> and validate against provider registry
 */

/** Parsed token from argv, e.g. --infra-cdk:region=us-east-1 */
export interface InfraProviderPrefixedArg {
  /** Raw argv token (for error messages) */
  raw: string;
  /** Must match thonnas.infra_provider.key */
  providerKey: string;
  /** Forwarded to provider as --<argKey> <value> (kebab-case segment) */
  argKey: string;
  value: string;
}

let pendingPrefixedArgs: InfraProviderPrefixedArg[] | undefined;

/** @intent Store args stripped before Commander parse so infra commands can forward them per provider */
export function setPendingInfraProviderPrefixedArgs(entries: InfraProviderPrefixedArg[]): void {
  pendingPrefixedArgs = entries;
}

/** @intent Consume pending prefixed args once per infra command run */
export function takePendingInfraProviderPrefixedArgs(): InfraProviderPrefixedArg[] {
  const out = pendingPrefixedArgs ?? [];
  pendingPrefixedArgs = undefined;
  return out;
}

/**
 * Match --providerKey:argName=value (value may contain '=').
 * providerKey and argName: letters, digits, hyphen, dot, underscore.
 */
const PREFIXED_ARG_RE = /^--([a-zA-Z0-9_.-]+):([a-zA-Z0-9_.-]+)=(.*)$/;

/** --providerKey:argName without '=' (value may be next argv token) */
const PREFIXED_ARG_KEY_ONLY_RE = /^--([a-zA-Z0-9_.-]+):([a-zA-Z0-9_.-]+)$/;

// @intent Recognize infra-scoped npm-style option for stripping from argv
export function tryParseInfraProviderPrefixedArg(token: string): InfraProviderPrefixedArg | null {
  const m = token.match(PREFIXED_ARG_RE);
  if (!m) return null;
  return {
    raw: token,
    providerKey: m[1],
    argKey: m[2],
    value: m[3],
  };
}

/**
 * Index of `infra` in argv for `thonnas infra <subcommand>`.
 * - Normal Node: [node, script.js, infra, plan, ...] → index 2
 * - Single executable (SEA): [thonnas.exe, infra, destroy, ...] → index 1
 * - Scans from argv[1] so odd wrappers still find `infra plan|apply|destroy`
 */
// @intent Support both node+script and SEA argv layouts when stripping provider flags
export function getThonnasCliUserArgIndex(argv: string[]): number {
  for (let i = 1; i < argv.length - 1; i++) {
    if (argv[i] === 'infra' && ['plan', 'apply', 'destroy'].includes(argv[i + 1])) {
      return i;
    }
  }
  return 2;
}

/**
 * When argv is `thonnas infra (plan|apply|destroy) ...`, strip provider-prefixed tokens
 * and queue them for the infra command. Other commands leave argv unchanged.
 *
 * Accepts `--key:opt=value` or `--key:opt value` (next token must not start with `-`).
 */
// @intent Preprocess process.argv so Commander does not reject npm-style provider flags
export function preprocessArgvForInfraProviderArgs(argv: string[]): string[] {
  const start = getThonnasCliUserArgIndex(argv);
  if (argv.length < start + 2) return argv;

  const rest = argv.slice(start);
  if (rest[0] !== 'infra') return argv;
  const sub = rest[1];
  if (sub !== 'plan' && sub !== 'apply' && sub !== 'destroy') {
    setPendingInfraProviderPrefixedArgs([]);
    return argv;
  }

  const head = rest.slice(0, 2);
  const tail = rest.slice(2);
  const kept: string[] = [];
  const entries: InfraProviderPrefixedArg[] = [];

  let i = 0;
  while (i < tail.length) {
    const t = tail[i];
    const parsedEq = tryParseInfraProviderPrefixedArg(t);
    if (parsedEq) {
      entries.push(parsedEq);
      i += 1;
      continue;
    }

    const keyOnly = t.match(PREFIXED_ARG_KEY_ONLY_RE);
    if (keyOnly) {
      const next = tail[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error(
          `Invalid provider flag "${t}": value required. Use ${t}=<value> or put the value as the next argument before other flags (e.g. ${t} us-east-2).`,
        );
      }
      entries.push({
        raw: `${t} ${next}`,
        providerKey: keyOnly[1],
        argKey: keyOnly[2],
        value: next,
      });
      i += 2;
      continue;
    }

    kept.push(t);
    i += 1;
  }

  setPendingInfraProviderPrefixedArgs(entries);
  const prefix = argv.slice(0, start);
  return [...prefix, ...head, ...kept];
}

export interface InfraProviderRouteInfo {
  componentKey: string;
  routeKey: string;
}

/**
 * @intent Ensure every --prefix:...=... references an installed infra provider route key
 */
export function validateInfraProviderPrefixedArgs(
  entries: InfraProviderPrefixedArg[],
  providers: InfraProviderRouteInfo[],
): void {
  if (entries.length === 0) return;
  const keys = new Set(providers.map((p) => p.routeKey));
  for (const e of entries) {
    if (!keys.has(e.providerKey)) {
      const list = [...keys].sort().join(', ') || '(none)';
      throw new Error(
        `Unknown infra provider prefix "${e.providerKey}" in ${e.raw}. ` +
          `Registered provider key(s): ${list}. ` +
          `Add or fix thonnas.infra_provider.key in the provider component's thonnas-package.json ` +
          `(e.g. components/<component-key>/thonnas-package.json), then use --<that-key>:<option>=<value> or --<that-key>:<option> <value>.`,
      );
    }
  }
}

/**
 * Build argv tail for one provider: --opt1 v1 --opt2 v2 (last duplicate arg key wins).
 */
// @intent Map scoped CLI flags to provider subprocess options for a single route key
export function buildForwardedArgsForProviderRoute(
  entries: InfraProviderPrefixedArg[],
  routeKey: string,
): string[] {
  const map = new Map<string, string>();
  for (const e of entries) {
    if (e.providerKey !== routeKey) continue;
    map.set(e.argKey, e.value);
  }
  const out: string[] = [];
  for (const [k, v] of map) {
    out.push(`--${k}`, v);
  }
  return out;
}

