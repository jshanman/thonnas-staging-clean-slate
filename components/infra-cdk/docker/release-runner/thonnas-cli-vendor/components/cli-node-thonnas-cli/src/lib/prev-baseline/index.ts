/**
 * Previous-release baseline: public entry point.
 * Commands call resolveBaseline() early (fail fast) and acquire() just before use,
 * then release(success) in a finally block.
 */

export { resolveBaseline, acquire, BASELINE_TMP_SUBDIR, BASELINE_MARKER_FILE, BASELINE_TREE_DIR } from './lifecycle';
export { resolveExplicitRef } from './ref-resolver';
export {
  findBaselineFlagConflict,
  describeBaseline,
  releaseBaseline,
  unscopedPackageName,
} from './command-baseline';
export type { BaselineFlagOptions } from './command-baseline';
export { sweepStaleBaselines, SWEEP_MAX_AGE_MS } from './sweep';
export { parseTagVersion, selectPreviousTag, resolvePreviousTag } from './tag-resolver';
export type {
  BaselineHandle,
  BaselineKind,
  BaselineMarker,
  BaselinePlan,
  BaselineRequest,
  ResolvedTag,
  TagContext,
} from './types';

