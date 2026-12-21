/**
 * AST Impact Index — declaration-range indexing via @ast-grep/napi
 *
 * Indexes each file's declaration ranges (function/method/class) with any leading `@usecase`
 * annotation (the Name component of `@usecase {Name}@{version} [{uuid}]` — version/uuid are not
 * captured, since journey cross-referencing matches on bare Name only), using an in-process
 * embedded AST engine (no shelling out to a separate binary). Cached per file (by mtime),
 * re-indexed only for changed files.
 *
 * @intent Supported languages are JavaScript/TypeScript/Tsx only — @ast-grep/napi's bundled
 * Lang enum does not include Go or Dart (verified empirically: Lang.Go/Lang.Dart are
 * `undefined`). Unsupported files contribute no declaration-range entries and fall back
 * entirely to the owned_paths glob signal (AC-8.3), which is always available regardless.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import type { Lang, SgNode } from '@ast-grep/napi';

// @intent Load the native ast-grep addon on first use, not at startup
// A native addon cannot be bundled as JS into the standalone executable (SEA), so the build embeds the platform's .node file as the
// `ast-grep-napi.node` SEA asset; at runtime it is extracted to a cache dir and loaded with process.dlopen (SEA `require` only loads builtins).
let seaBinding: typeof import('@ast-grep/napi') | undefined;
function loadFromSea(): typeof import('@ast-grep/napi') | undefined {
  let sea: typeof import('node:sea');
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    sea = require('node:sea');
    if (!sea.isSea()) return undefined;
  } catch {
    return undefined;
  }
  if (seaBinding) return seaBinding;
  const bytes = Buffer.from(sea.getRawAsset('ast-grep-napi.node') as ArrayBuffer);
  const hash = require('crypto').createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const dir = path.join(require('os').tmpdir(), 'thonnas-native', hash);
  const file = path.join(dir, 'ast-grep-napi.node');
  if (!fs.existsSync(file) || fs.statSync(file).size !== bytes.length) {
    fs.mkdirpSync(dir);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, file);
  }
  const mod = { exports: {} as any };
  process.dlopen(mod as unknown as NodeModule, file);
  seaBinding = mod.exports;
  return seaBinding;
}

function napi(): typeof import('@ast-grep/napi') {
  try {
    const embedded = loadFromSea();
    if (embedded) return embedded;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('@ast-grep/napi');
  } catch (error: unknown) {
    throw new Error(`@ast-grep/napi is not available in this build of the CLI (${(error as Error).message}). Reinstall the CLI or run \`thonnas journeys\` from a CLI installed with npm.`);
  }
}

const DECLARATION_KINDS = new Set(['function_declaration', 'method_definition', 'class_declaration']);
// @intent Global flag (Phase 7, AC-17.2) — a single leading comment block can carry more than
// one @usecase tag (same block already carries @action alongside @usecase in the real
// convention), so every tag in the block must be collected, not just the first
const USECASE_COMMENT_RE = /@usecase\s+([\w.-]+)/g;

function langForExtension(ext: string): Lang | null {
  switch (ext) {
    case '.ts':
      return napi().Lang.TypeScript;
    case '.tsx':
      return napi().Lang.Tsx;
    case '.js':
    case '.jsx':
      return napi().Lang.JavaScript;
    default:
      // @intent Go/Dart have no bundled grammar in @ast-grep/napi — caller falls back to owned_paths
      return null;
  }
}

export interface DeclarationRange {
  kind: string;
  startLine: number;
  endLine: number;
  useCaseNames?: string[];
}

export interface FileIndexEntry {
  mtimeMs: number;
  declarations: DeclarationRange[];
}

// @intent Extract every @usecase name in the leading comment block, if any, for a declaration
// node (Phase 7, AC-17.2 — a declaration can carry more than one tag in the same block). Walks
// up through an `export_statement` wrapper first — `export function foo() {}` nests the
// declaration inside export_statement, so the comment is a sibling of the wrapper, not of the
// declaration itself (confirmed empirically: without this, every exported declaration — the
// overwhelmingly common case — would silently never pick up its annotation).
function leadingUseCaseNames(node: SgNode): string[] | undefined {
  let candidate: SgNode = node;
  const parent = node.parent();
  if (parent && String(parent.kind()) === 'export_statement') {
    candidate = parent;
  }
  // @intent FEAT-015 — decorated members (NestJS `@Post()` handlers, Angular members) have their decorators as
  // preceding siblings in the class body, so a comment above the decorators is not `prev()` of the method; skip
  // decorator siblings first so that conventional placement (comment, then decorators, then member) is recognized
  let prev = candidate.prev();
  while (prev && String(prev.kind()) === 'decorator') {
    prev = prev.prev();
  }
  if (!prev || String(prev.kind()) !== 'comment') return undefined;
  const names: string[] = [];
  let match: RegExpExecArray | null;
  USECASE_COMMENT_RE.lastIndex = 0;
  while ((match = USECASE_COMMENT_RE.exec(prev.text())) !== null) {
    names.push(match[1]);
  }
  return names.length > 0 ? names : undefined;
}

// @intent Walk the parse tree collecting declaration ranges at any nesting depth
const FUNCTION_VALUE_KINDS = new Set(['arrow_function', 'function_expression']);
const BINDING_STATEMENT_KINDS = new Set(['lexical_declaration', 'variable_declaration']);

// @intent FEAT-015 (coverage only, opt-in) — a variable statement that binds an arrow/function expression
// (`const h = () => ...`, `export const h = function() {}`, `var f = () => ...`) is a declaration; the comment attaches
// to the whole statement (or to its `export_statement` wrapper), so `const x = 1, y = () => 2` shares one tag
function bindsFunction(statement: SgNode): boolean {
  for (const declarator of statement.children()) {
    if (String(declarator.kind()) !== 'variable_declarator') continue;
    if (declarator.children().some((c) => FUNCTION_VALUE_KINDS.has(String(c.kind())))) return true;
  }
  return false;
}

function collectDeclarations(node: SgNode, out: DeclarationRange[], extraKinds = false): void {
  const kind = String(node.kind());
  if (extraKinds) {
    const isBinding = BINDING_STATEMENT_KINDS.has(kind) && bindsFunction(node);
    // class property arrows: `handler = () => {}` (decorators are children of the field, so no sibling skipping)
    const isField = kind === 'public_field_definition' && node.children().some((c) => FUNCTION_VALUE_KINDS.has(String(c.kind())));
    if (isBinding || isField) {
      const range = node.range();
      out.push({
        kind: isBinding ? 'function_binding' : 'field_function',
        startLine: range.start.line + 1,
        endLine: range.end.line + 1,
        useCaseNames: leadingUseCaseNames(node),
      });
    }
  }
  if (DECLARATION_KINDS.has(kind)) {
    const range = node.range();
    out.push({
      kind,
      startLine: range.start.line + 1,
      endLine: range.end.line + 1,
      useCaseNames: leadingUseCaseNames(node),
    });
  }
  for (const child of node.children()) {
    collectDeclarations(child, out, extraKinds);
  }
}

// @intent Parse one file's declaration ranges; returns null for AST-unsupported languages
export interface IndexFileOptions {
  /** Also index variable-bound arrow/function expressions and class property arrows (journeys coverage only; default false so
   * `journeys impact` behavior is unchanged). */
  extraKinds?: boolean;
}

export function indexFileDeclarations(filePath: string, content: string, options: IndexFileOptions = {}): DeclarationRange[] | null {
  const lang = langForExtension(path.extname(filePath));
  if (lang === null) return null;
  const root = napi().parse(lang, content).root();
  const declarations: DeclarationRange[] = [];
  collectDeclarations(root, declarations, options.extraKinds === true);
  return declarations;
}

// @intent Per-file cache keyed by mtime — re-index only when a file actually changed
export class AstImpactIndex {
  private cache: Map<string, FileIndexEntry> = new Map();

  async getDeclarations(filePath: string): Promise<DeclarationRange[] | null> {
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return null;
    }
    const cached = this.cache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.declarations;
    }
    const content = await fs.readFile(filePath, 'utf8');
    const declarations = indexFileDeclarations(filePath, content);
    if (declarations === null) return null;
    this.cache.set(filePath, { mtimeMs: stat.mtimeMs, declarations });
    return declarations;
  }

  // @intent Intersect a file's changed-line ranges against its cached declaration ranges —
  // not the hunk's text content, the actual changed-line set (AC-8.2)
  async touchedDeclarations(
    filePath: string,
    changedLineRanges: Array<{ start: number; end: number }>,
  ): Promise<DeclarationRange[]> {
    const declarations = await this.getDeclarations(filePath);
    if (!declarations) return [];
    return declarations.filter((decl) =>
      changedLineRanges.some((r) => decl.startLine <= r.end && decl.endLine >= r.start),
    );
  }
}

