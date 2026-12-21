/**
 * Classify `git apply` stderr so PatchApplier can choose recovery vs fail-fast.
 *
 * Git 2.55 changed parse_fragment errors from `corrupt patch at line N` to
 * `corrupt patch at <path>:<N>` (and `<stdin>:N`). That message still means
 * git could not parse a hunk, which for Thonnas add-only / stale-context
 * patches is recovery-eligible (additive-context, host AI merge).
 */

export type GitApplyErrorType = 'corrupt' | 'path' | 'format' | 'context' | 'unknown';

// @intent Match git apply parse_fragment locators across Git 2.54 and 2.55+
const PARSE_FRAGMENT_AT_LINE = /corrupt patch at line \d+/i;
const PARSE_FRAGMENT_AT_FILE = /corrupt patch at .+:\d+/i;

// @intent Detect a patch we wrote that still has unified-diff structure
export function looksLikeUnifiedDiff(patchContent?: string): boolean {
  if (!patchContent) return false;
  return /^(--- |\+\+\+ |@@ )/m.test(patchContent);
}

// @intent Map git apply stderr to PatchApplier recovery vs terminal failure
export function classifyGitApplyError(
  errorMsg: string,
  patchContent?: string,
): GitApplyErrorType {
  const msg = errorMsg.toLowerCase();
  const parseFragment =
    PARSE_FRAGMENT_AT_LINE.test(errorMsg) || PARSE_FRAGMENT_AT_FILE.test(errorMsg);

  // @intent Treat parse_fragment locators as stale-hunk context, not garbage input
  if (parseFragment) {
    return 'context';
  }
  // @intent Unified diffs we wrote: remaining "corrupt patch" is still recovery-eligible
  if (looksLikeUnifiedDiff(patchContent) && msg.includes('corrupt patch')) {
    return 'context';
  }

  // @intent Detect patch format/corruption errors
  if (
    msg.includes('corrupt patch') ||
    msg.includes('unrecognized input') ||
    msg.includes('patch fragment without header')
  ) {
    return 'corrupt';
  }

  // @intent Detect path-related errors (file not found, wrong path)
  if (
    msg.includes('no such file or directory') ||
    msg.includes("can't find file to patch") ||
    msg.includes('does not exist in index')
  ) {
    return 'path';
  }

  // @intent Detect patch format errors (malformed diff)
  if (
    msg.includes('does not have valid patch') ||
    msg.includes('corrupt') ||
    msg.includes('invalid patch format')
  ) {
    return 'format';
  }

  // @intent Detect context mismatch (file changed, needs intelligent merge)
  if (
    msg.includes('patch failed') ||
    msg.includes('patch does not apply') ||
    msg.includes('while searching for') ||
    msg.includes('hunks failed') ||
    msg.includes('with fuzz') ||
    msg.includes('offset')
  ) {
    return 'context';
  }

  return 'unknown';
}

