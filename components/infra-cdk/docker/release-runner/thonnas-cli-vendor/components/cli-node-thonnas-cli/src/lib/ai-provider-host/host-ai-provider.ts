/**
 * Host AI Provider adapter
 *
 * Implements the minimal generate contract that CLI-internal prompt callers
 * (`wiring_extraction`, `module_removal`) consume, backed by the host runtime via
 * `hostGenerate`. Replaces the legacy `ai-providers/base.AIProvider` + `AIProviderFactory`
 * acquisition path: callers now resolve the project's host provider once and pass this
 * adapter to e.g. `AIModuleWiringExtractor`.
 *
 * Seam-injected (via `HostGenerateSeams`) so callers/tests stay offline (L-15/L-27).
 */

import { hostGenerate, type HostGenerateSeams } from './host-generate';
import { resolveHostProvider } from './host-provider';

/** Generate request shape mirroring the legacy `AIGenerateRequest`. */
export interface HostAiGenerateRequest {
  system: string;
  user: string;
  temperature?: number;
  /** Accepted for legacy-call compatibility; the host provider lib governs token limits. */
  maxTokens?: number;
}

/**
 * Minimal AI provider contract consumed by wiring/removal callers. Structurally compatible
 * with the deleted `ai-providers/base.AIProvider` (`name`, `generate → string`, `isAvailable`).
 */
export interface HostWiringAiProvider {
  readonly name: string;
  generate(request: HostAiGenerateRequest): Promise<string>;
  isAvailable(): Promise<boolean>;
}

/**
 * Host-backed AI provider for a single internal use case. Resolves the project's default
 * host provider lib; `create` returns `undefined` when none is configured so callers can
 * skip or raise a tailored error.
 */
export class HostAiProvider implements HostWiringAiProvider {
  readonly name: string;

  private constructor(
    private readonly projectRoot: string,
    private readonly useCase: string,
    providerKey: string,
    private readonly seams: HostGenerateSeams,
  ) {
    this.name = providerKey;
  }

  // @intent Resolve the project host provider; undefined when none configured
  static async create(
    projectRoot: string,
    useCase: string,
    seams: HostGenerateSeams = {},
  ): Promise<HostAiProvider | undefined> {
    const resolved = await resolveHostProvider(projectRoot, seams);
    if (!resolved) return undefined;
    return new HostAiProvider(projectRoot, useCase, resolved.providerKey, seams);
  }

  // @intent Provider resolved at create time; runtime load/availability is checked on generate
  async isAvailable(): Promise<boolean> {
    return true;
  }

  // @intent Delegate to the host runtime, returning plain text like the legacy contract
  async generate(request: HostAiGenerateRequest): Promise<string> {
    const result = await hostGenerate(
      this.projectRoot,
      {
        useCase: this.useCase,
        system: request.system,
        user: request.user,
        temperature: request.temperature,
      },
      this.seams,
    );
    return result.content;
  }
}

