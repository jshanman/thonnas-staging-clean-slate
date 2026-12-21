import * as fs from 'fs-extra';
import * as path from 'path';
import { DiscoveredLib } from '../discovery';
import { RequiresStrategyEntry, ThonnasPackage } from '../types';

/**
 * Strategy-scoped rule resolution for `thonnas ai sync` (arch-thonnas FEAT-001 US-16).
 *
 * A strategy spec (`<lib>/spec/strategies/<key>.json`) may declare `rulesync: ".rulesync/strategies/<folder>"`.
 * The rules under `<lib>/<rulesync>/rules/` reach a project only when that strategy is *active*: some discovered
 * package `implements_strategies` or `requires_strategies` the spec key, or a key the spec `supersedes`.
 * This module computes the active set and resolves the rule directories; the aggregator copies them.
 */

/** Prefix of every aggregated strategy rule: `strategy--<key>--<file>`. */
export const STRATEGY_RULE_PREFIX = 'strategy--';

/** File name of the spec template that every lib ships and that is never a catalog entry. */
const STRATEGY_SPEC_TEMPLATE = 'TEMPLATE.json';

export interface StrategyPackageRef {
  name: string;
  package: ThonnasPackage;
}

export interface LoadedStrategySpec {
  key: string;
  /** Lib-relative folder declared by the spec, e.g. `.rulesync/strategies/config.dynamic-params`. */
  rulesync?: string;
  supersedes: string[];
  lib: DiscoveredLib;
}

export interface StrategyRuleSource {
  /** Spec key that owns the rules (used for the `strategy--<key>--` prefix). */
  key: string;
  lib: DiscoveredLib;
  /** Absolute `<lib>/<rulesync>` folder (the aggregator copies its `rules/`). */
  rulesyncPath: string;
  /** Absolute `<lib>/<rulesync>/rules`. */
  rulesDir: string;
  /** Every file under `rulesDir` (walked once here; the aggregator copies this list). */
  ruleFiles: string[];
  /** The active key that activated this source: `key` itself or one of its `supersedes` entries. */
  activatedBy: string;
}

// @intent Recursive, name-sorted file walk shared by the strategy resolver and the aggregator
export async function collectFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  await visit(directory);
  return files;
}

function strategyKeyOf(entry: RequiresStrategyEntry): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object' && typeof entry.strategy === 'string') return entry.strategy;
  return undefined;
}

// @intent Union of implements_strategies and requires_strategies keys across every discovered package (AC-16.1)
export function collectActiveStrategies(packages: StrategyPackageRef[]): Set<string> {
  const active = new Set<string>();
  for (const pkg of packages) {
    const thonnas = pkg.package?.thonnas;
    if (!thonnas) continue;
    for (const key of thonnas.implements_strategies ?? []) {
      if (typeof key === 'string' && key) active.add(key);
    }
    for (const entry of thonnas.requires_strategies ?? []) {
      const key = strategyKeyOf(entry);
      if (key) active.add(key);
    }
  }
  return active;
}

function libKeyOf(lib: DiscoveredLib): string {
  return lib.key || lib.name;
}

// @intent Read each lib's spec/strategies/*.json once; a malformed spec is a warning, never a throw (AC-16.4)
export async function loadStrategySpecs(
  libs: DiscoveredLib[],
  warnings: string[],
): Promise<Map<string, LoadedStrategySpec>> {
  const specs = new Map<string, LoadedStrategySpec>();
  for (const lib of [...libs].sort((a, b) => libKeyOf(a).localeCompare(libKeyOf(b)) || a.path.localeCompare(b.path))) {
    const specDir = path.join(lib.path, 'spec', 'strategies');
    if (!(await fs.pathExists(specDir))) continue;
    const entries = (await fs.readdir(specDir)).filter((name) => name.endsWith('.json') && name !== STRATEGY_SPEC_TEMPLATE).sort();
    for (const entry of entries) {
      const specPath = path.join(specDir, entry);
      let data: any;
      try {
        data = await fs.readJson(specPath);
      } catch (error: any) {
        warnings.push(`Strategy spec skipped: ${specPath.replace(/\\/g, '/')} in lib "${libKeyOf(lib)}" is not valid JSON (${error.message}).`);
        continue;
      }
      if (!data || typeof data !== 'object' || typeof data.key !== 'string' || !data.key) {
        warnings.push(`Strategy spec skipped: ${specPath.replace(/\\/g, '/')} in lib "${libKeyOf(lib)}" has no string "key".`);
        continue;
      }
      if (specs.has(data.key)) {
        warnings.push(
          `Strategy spec skipped: "${data.key}" in lib "${libKeyOf(lib)}" is already declared by lib "${libKeyOf(specs.get(data.key)!.lib)}"; the first declaration wins.`,
        );
        continue;
      }
      specs.set(data.key, {
        key: data.key,
        rulesync: typeof data.rulesync === 'string' && data.rulesync ? data.rulesync : undefined,
        supersedes: Array.isArray(data.supersedes) ? data.supersedes.filter((k: unknown): k is string => typeof k === 'string') : [],
        lib,
      });
    }
  }
  return specs;
}

// @intent Resolve the rule folders of every active strategy (own key or a superseded key); a declared folder without rules/ warns and yields nothing (AC-16.2)
export async function resolveStrategyRuleSources(
  active: Set<string>,
  specs: Map<string, LoadedStrategySpec>,
  warnings: string[],
): Promise<StrategyRuleSource[]> {
  const sources: StrategyRuleSource[] = [];
  for (const key of [...specs.keys()].sort()) {
    const spec = specs.get(key)!;
    if (!spec.rulesync) continue;
    const activatedBy = active.has(spec.key) ? spec.key : spec.supersedes.find((old) => active.has(old));
    if (!activatedBy) continue;

    const rulesyncPath = path.join(spec.lib.path, spec.rulesync);
    const rulesDir = path.join(rulesyncPath, 'rules');
    const missing = `Strategy rules missing: strategy "${spec.key}" declares rulesync "${spec.rulesync}" in lib "${libKeyOf(spec.lib)}" but ${rulesDir.replace(/\\/g, '/')}`;
    if (!(await fs.pathExists(rulesDir))) {
      warnings.push(`${missing} does not exist.`);
      continue;
    }
    const ruleFiles = await collectFiles(rulesDir);
    if (ruleFiles.length === 0) {
      warnings.push(`${missing} contains no rule files.`);
      continue;
    }
    sources.push({ key: spec.key, lib: spec.lib, rulesyncPath, rulesDir, ruleFiles, activatedBy });
  }
  return sources;
}

/** The `strategy:` / `stages:` lines of a rule's YAML frontmatter (`undefined` when the file has no frontmatter). */
export interface RuleFrontmatter {
  strategy?: string;
  /** `stages:` entries (flow list `[a, b]` or YAML block list), trimmed; `undefined` when the key is absent. */
  stages?: string[];
  /** Offset just past the closing `---` line (where the body starts). */
  bodyStart: number;
}

export const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function unquote(value: string): string {
  return value.replace(/^["']|["']$/g, '');
}

/** `stages:` as a flow list (`stages: [a, b]`) or a YAML block list (`stages:` followed by `- a` lines). */
function readStagesList(frontmatter: string): string[] | undefined {
  const flow = frontmatter.match(/^stages:[ \t]*\[([^\]]*)\][ \t]*$/m);
  if (flow) return flow[1].split(',').map((s) => unquote(s.trim())).filter(Boolean);
  // block list: `- item` lines, indented or at column 0 (both are valid YAML)
  const block = frontmatter.match(/^stages:[ \t]*\r?\n((?:[ \t]*-[ \t]+[^\r\n]*(?:\r?\n|$))+)/m);
  if (!block) return undefined;
  return block[1]
    .split(/\r?\n/)
    .map((line) => line.match(/^[ \t]*-[ \t]+(.*?)[ \t]*$/)?.[1])
    .filter((v): v is string => v !== undefined)
    .map(unquote)
    .filter(Boolean);
}

// @intent Read a strategy rule's frontmatter once with regexes (no YAML dependency): strategy scalar + stages flow list
export function readRuleFrontmatter(content: string): RuleFrontmatter | undefined {
  const frontmatter = content.match(FRONTMATTER_RE);
  if (!frontmatter) return undefined;
  const strategy = frontmatter[1].match(/^strategy:[ \t]*(.+?)[ \t]*$/m)?.[1];
  return { strategy: strategy === undefined ? undefined : unquote(strategy), stages: readStagesList(frontmatter[1]), bodyStart: frontmatter[0].length };
}

/** Marker that opens the stage banner stamped into every aggregated strategy rule (grep token for the stage hooks). */
export const STRATEGY_RULE_BANNER = 'Strategy rule:';

/** Banner stages value for a rule that declares no (or an empty) `stages:` list: matches no stage, so the rule is inert rather than global. */
export const STRATEGY_RULE_NO_STAGES = 'none';

/**
 * Body line stamped under the frontmatter of every copied strategy rule. rulesync keeps only the frontmatter keys it
 * knows (`description`, `globs`, …) and drops `strategy:` / `stages:` from every target it writes (`.cursor/rules/*.mdc`,
 * `.claude/rules/*.md`, `AGENTS.md`, …), so the stage metadata must also live in the body to reach the stage hooks.
 */
// @intent Render the one-line stage banner stamped under the frontmatter of every copied strategy rule
export function renderStrategyRuleBanner(key: string, stages: string[]): string {
  return `> **${STRATEGY_RULE_BANNER}** \`${key}\` — stages: ${stages.join(', ')}`;
}

// @intent Insert the stage banner as the first body line (file's own EOL; an existing banner is replaced, so the result
// always reflects the current frontmatter), leaving the frontmatter byte-identical
export function stampStrategyRuleBanner(content: string, key: string, stages: string[]): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const banner = renderStrategyRuleBanner(key, stages);
  const frontmatter = readRuleFrontmatter(content);
  const head = frontmatter ? content.slice(0, frontmatter.bodyStart) : '';
  let body = (frontmatter ? content.slice(frontmatter.bodyStart) : content).replace(/^(\r?\n)+/, '');
  if (body.startsWith(`> **${STRATEGY_RULE_BANNER}**`)) {
    // a stale or identical banner from an earlier stamp: drop it and re-stamp from the frontmatter
    body = body.replace(/^[^\r\n]*(?:\r?\n)*/, '');
  }
  return `${head}${frontmatter ? eol : ''}${banner}${eol}${eol}${body}`;
}

