/**
 * Wiring `@intent` anchors (P10d).
 *
 * A *minimal single-line* anchor placed immediately above each module wiring
 * insertion: `<leader> @intent [<module>] <purpose>` (leader `//` or `#` per
 * language). Anchors are stable, greppable, order-independent markers that let the
 * host AI merge multi-module wiring by **anchor lookup** instead of brittle `git
 * apply` diff context (multiple modules patch the same wiring file in any order).
 *
 * Strategy/language context is supplied via the merge prompt, NOT stored in the
 * anchor, keeping source noise to a minimum.
 */

/** Comment leader per language for single-line anchors (default `//`). */
const LINE_COMMENT_LEADER: Record<string, string> = {
  typescript: '//',
  tsx: '//',
  javascript: '//',
  jsx: '//',
  go: '//',
  java: '//',
  kotlin: '//',
  swift: '//',
  scala: '//',
  rust: '//',
  dart: '//',
  c: '//',
  cpp: '//',
  csharp: '//',
  cs: '//',
  php: '//',
  python: '#',
  py: '#',
  ruby: '#',
  rb: '#',
  yaml: '#',
  yml: '#',
  toml: '#',
  sh: '#',
  bash: '#',
  shell: '#',
  dockerfile: '#',
  r: '#',
};

// @intent Resolve the single-line comment leader for a language (default //)
export function wiringIntentCommentLeader(language: string | undefined): string {
  if (!language) return '//';
  return LINE_COMMENT_LEADER[language.trim().toLowerCase()] ?? '//';
}

// @intent Build a minimal single-line wiring anchor for a module
export function buildWiringIntentAnchor(
  moduleName: string,
  purpose: string,
  language: string | undefined,
): string {
  const leader = wiringIntentCommentLeader(language);
  const cleanPurpose = purpose.replace(/\s+/g, ' ').trim();
  return `${leader} @intent [${moduleName}] ${cleanPurpose}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// @intent Pattern that matches any @intent anchor for a specific module
export function wiringIntentAnchorPattern(moduleName: string): RegExp {
  return new RegExp(`@intent\\s*\\[${escapeRegExp(moduleName)}\\]`);
}

// @intent True when text already carries an @intent anchor for the module
export function hasWiringIntentAnchor(text: string, moduleName: string): boolean {
  return wiringIntentAnchorPattern(moduleName).test(text);
}

// @intent True for any wiring @intent anchor line (module-agnostic)
function isAnyAnchorLine(content: string): boolean {
  return /@intent\s*\[[^\]]+\]/.test(content);
}

interface HunkHeader {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  trailer: string;
}

function parseHunkHeader(line: string): HunkHeader | null {
  const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
  if (!m) return null;
  return {
    oldStart: parseInt(m[1], 10),
    oldCount: m[2] === undefined ? 1 : parseInt(m[2], 10),
    newStart: parseInt(m[3], 10),
    newCount: m[4] === undefined ? 1 : parseInt(m[4], 10),
    trailer: m[5] ?? '',
  };
}

function formatHunkHeader(h: HunkHeader): string {
  return `@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@${h.trailer}`;
}

/**
 * Inject `@intent [<module>]` anchors into a unified diff so each contiguous run of
 * added wiring lines is preceded by one anchor (added as a `+` line). Deterministic,
 * no AI: re-counts the affected hunk's `+` size. Skips runs that already start with an
 * anchor line and runs whose first added content is blank/whitespace.
 *
 * @param patchContent unified diff (single file) from the wiring extractor
 * @param moduleName module key for the anchor, e.g. `tm-user`
 * @param language language for the comment leader
 * @param purpose anchor purpose text (default: `wire <module>`)
 */
// @intent Guarantee install-time wiring patches carry @intent anchors above additions
export function injectWiringAnchorsIntoPatch(
  patchContent: string,
  moduleName: string,
  language: string | undefined,
  purpose?: string,
): string {
  if (!patchContent.trim()) return patchContent;
  const anchorText = buildWiringIntentAnchor(moduleName, purpose ?? `wire ${moduleName}`, language);
  // @intent Detect CRLF so injected lines match the patch's line endings
  const usesCrlf = /\r\n/.test(patchContent);
  const eol = usesCrlf ? '\r\n' : '\n';
  const lines = patchContent.split(/\r?\n/);

  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const header = parseHunkHeader(line);
    if (!header) {
      out.push(line);
      i++;
      continue;
    }

    // @intent Collect the hunk body (until next @@ or EOF) then rewrite with anchors
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (lines[j].startsWith('@@ ')) break;
      body.push(lines[j]);
    }

    let addedAnchors = 0;
    const newBody: string[] = [];
    for (let k = 0; k < body.length; k++) {
      const bodyLine = body[k];
      const isAdd = bodyLine.startsWith('+') && !bodyLine.startsWith('+++');
      const prevWasAdd =
        k > 0 && body[k - 1].startsWith('+') && !body[k - 1].startsWith('+++');
      if (isAdd && !prevWasAdd) {
        const content = bodyLine.slice(1);
        const startsWithAnchor = isAnyAnchorLine(content);
        const isBlank = content.trim() === '';
        if (!startsWithAnchor && !isBlank) {
          // @intent Mirror the added line's leading whitespace for clean indentation
          const indent = content.match(/^\s*/)?.[0] ?? '';
          newBody.push(`+${indent}${anchorText}`);
          addedAnchors++;
        }
      }
      newBody.push(bodyLine);
    }

    const rewrittenHeader: HunkHeader = {
      ...header,
      newCount: header.newCount + addedAnchors,
    };
    out.push(formatHunkHeader(rewrittenHeader));
    out.push(...newBody);
    i = j;
  }

  return out.join(eol);
}

