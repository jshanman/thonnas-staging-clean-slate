/**
 * Host AI Provider — runtime conformance helper
 *
 * Validates that an object returned by a lib's `runtime_entry` factory conforms to
 * the `AiProviderRuntime` contract. Owned by the CLI and intentionally
 * provider-agnostic so a third-party lib's own tests (P7–P9) can reuse it to prove
 * conformance without depending on CLI internals.
 */

import type { AiProviderRuntime } from './contract';

/** Thrown when a loaded runtime does not satisfy the `AiProviderRuntime` contract. */
export class RuntimeConformanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuntimeConformanceError';
  }
}

// @intent Narrow an unknown loaded runtime to AiProviderRuntime or throw clearly
export function assertConformsToRuntime(
  value: unknown,
  context = 'AI provider runtime',
): asserts value is AiProviderRuntime {
  if (value === null || typeof value !== 'object') {
    throw new RuntimeConformanceError(
      `${context} must be an object, received ${value === null ? 'null' : typeof value}.`,
    );
  }
  const runtime = value as Record<string, unknown>;

  if (typeof runtime.defaultModel !== 'string' || runtime.defaultModel.length === 0) {
    throw new RuntimeConformanceError(`${context} must expose a non-empty string "defaultModel".`);
  }
  if (typeof runtime.isAvailable !== 'function') {
    throw new RuntimeConformanceError(`${context} must implement "isAvailable()".`);
  }
  if (typeof runtime.merge !== 'function') {
    throw new RuntimeConformanceError(`${context} must implement "merge()".`);
  }
  if (runtime.prompt !== undefined && typeof runtime.prompt !== 'function') {
    throw new RuntimeConformanceError(`${context} "prompt" must be a function when present.`);
  }
  if (runtime.validateMerge !== undefined && typeof runtime.validateMerge !== 'function') {
    throw new RuntimeConformanceError(`${context} "validateMerge" must be a function when present.`);
  }
}

// @intent Boolean variant for callers that prefer a predicate over a throw
export function isConformingRuntime(value: unknown): value is AiProviderRuntime {
  try {
    assertConformsToRuntime(value);
    return true;
  } catch {
    return false;
  }
}

