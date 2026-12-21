/**
 * What the CLI knows about the monetization gates (FEAT-005 US-9). The marketplace decides and sends them at login and on refresh; the CLI keeps
 * them in the `monetization_gates` section of `~/.thonnas/params.json`, asks again when they are older than their window, and uses the built-in
 * defaults when it has nothing (revenue share on, the four paid paths off). The server still enforces every gate itself (AC-9.7), so this is
 * only the early, plain refusal and the message.
 *
 * Nothing here may fail a command: every read of the login token, the file or the marketplace that goes wrong means "keep what we have".
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import { AuthTokenResolver } from '../auth-token-resolver';
import { ParamsStore } from '../cli-params/params-store';
import { Logger } from '../logger';
import { normalizeRegistryUrl } from '../project-link/project-link-store';
import { fetchDecisions } from './decisions-client';
import { BUILT_IN_GATES, GATES_SECTION, isStale, parseStoredDecisions, toStoredDecisions, type GateDecisions, type MonetizationFeature } from './decisions';

export interface MonetizationGatesOptions {
  registryUrl: string;
  resolveToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Test only: the home folder of the params file. */
  home?: string;
  now?: () => number;
}

export class MonetizationGates {
  private state: Readonly<Record<MonetizationFeature, boolean>> = BUILT_IN_GATES;
  private fresh?: Promise<void>;
  private corrected = false;
  /** True when the gates in use were read from the marketplace in this run, not from the file. */
  private current = false;
  private rechecked = false;

  constructor(private readonly options: MonetizationGatesOptions) {}

  // @intent Resolve the login token; any failure means signed out
  private async token(): Promise<string | null> {
    try {
      return await (this.options.resolveToken ?? (() => AuthTokenResolver.resolveToken()))();
    } catch (error: unknown) {
      Logger.debug(`Could not resolve the login token for the gates: ${(error as Error).message}`);
      return null;
    }
  }

  // @intent Ask the marketplace and keep the answer; null when it cannot be had
  private async ask(token: string): Promise<GateDecisions | null> {
    const fetched = await fetchDecisions({ registryUrl: this.options.registryUrl, token, fetchImpl: this.options.fetchImpl, timeoutMs: this.options.timeoutMs });
    if (fetched) await ParamsStore.writeSection(GATES_SECTION, this.options.registryUrl, toStoredDecisions(fetched), this.options.home);
    return fetched;
  }

  // @intent Apply an answer from the marketplace to what the CLI holds
  private apply(fetched: GateDecisions | null): void {
    if (!fetched) return;
    this.state = fetched.features;
    this.current = true;
  }

  /**
   * Once per process: use the stored decision while it is in its window, else ask once. A failed ask keeps the stored values, or the defaults.
   * Signed out: the defaults, nothing read or stored (AC-9.3, AC-9.6). Never throws.
   */
  // @intent Load the gates once per process
  ensureFresh(): Promise<void> {
    this.fresh ??= this.load().catch((error: unknown) => Logger.debug(`Could not load the monetization gates: ${(error as Error).message}`));
    return this.fresh;
  }

  private async load(): Promise<void> {
    const token = await this.token();
    if (!token) return;
    const stored = await ParamsStore.readSection(GATES_SECTION, this.options.registryUrl, parseStoredDecisions, this.options.home);
    if (stored && !isStale(stored, this.options.now?.())) {
      this.state = stored.features;
      return;
    }
    const fetched = await this.ask(token);
    this.apply(fetched);
    if (!fetched) this.state = stored?.features ?? BUILT_IN_GATES;
  }

  /**
   * Before the CLI refuses on a copy it read from the file, ask once whether it still holds: a gate turned back on must not stay refused for the rest of
   * the window. A copy read from the marketplace in this run is already current, so nothing is asked. Never more than once per process, never throws.
   */
  // @intent Double-check a refusal that rests on the stored copy
  async recheck(): Promise<void> {
    if (this.current || this.rechecked) return;
    this.rechecked = true;
    await this.askQuietly();
  }

  /**
   * The stored copy was stale and the server refused (AC-9.10): read the decisions once more and keep them; the refusal is then shown with the current
   * state. Never more than once per process, never throws.
   */
  // @intent Re-read the gates after a server refusal
  async refreshOnce(): Promise<void> {
    if (this.corrected) return;
    this.corrected = true;
    await this.askQuietly();
  }

  private async askQuietly(): Promise<void> {
    try {
      const token = await this.token();
      if (token) this.apply(await this.ask(token));
    } catch (error: unknown) {
      Logger.debug(`Could not re-read the monetization gates: ${(error as Error).message}`);
    }
  }

  // @intent Say whether a feature is on in the decision the CLI holds
  isEnabled(feature: MonetizationFeature): boolean {
    return this.state[feature];
  }
}

let shared: { registryUrl: string; gates: MonetizationGates } | undefined;

// @intent Share one instance per registry in this process
export function monetizationGatesFor(options: MonetizationGatesOptions): MonetizationGates {
  const key = normalizeRegistryUrl(options.registryUrl);
  if (!shared || shared.registryUrl !== key) shared = { registryUrl: key, gates: new MonetizationGates(options) };
  return shared.gates;
}

// @intent Reset the shared instance in tests
export function resetMonetizationGates(): void {
  shared = undefined;
}

