/**
 * Journeys Coverage — how much code is linked to a `@usecase` and to a journey (FEAT-015 US-4).
 *
 * Model (design Section 8, amendments A3-A6, plan-tasks review R1-R11):
 * - Item = an indexed declaration (existing kinds plus, opt-in, variable-bound arrow/function expressions and class
 *   property arrows), or one file-level item for a file with no indexed declaration or in a language the AST cannot parse.
 * - Use-case-linked = the declaration carries a `@usecase`, or (unless directOnly) an enclosing declaration does (inherited).
 *   A file-level item is linked when the file text contains a `@usecase`.
 * - Journey-linked = a linked Name is in the journey-level or step-level ids of an ACTIVE journey whose `owned_paths`
 *   (relative to that journey's own unit directory) match the file.
 * - Each file belongs to its nearest owning unit (assignment uses the full unscoped unit list); files outside every
 *   unit form the `(unowned)` bucket; installed libs are excluded unless includeLibs.
 *
 * @usecase JourneyCoverage@1.0.0
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { nameMatchesGlob } from '../discovery';
import { ThonnasError } from '../errors';
import { indexFileDeclarations, DeclarationRange } from './ast-impact-index';
import { JourneyValidator, JourneyRecord, JourneyUnit, JourneyValidateOptions } from './journey-validator';
import { matchesOwnedPaths } from './journeys-impact';
import { listUnitSourceFiles } from './source-files';
import { UseCaseLinkIndex } from './use-case-link-index';
import { COVERAGE_TOOL_ERROR_EXIT_CODE, ResolvedExcludes, DEFAULT_EXCLUDES, EffectiveThresholds } from './coverage-config';

const USECASE_TEXT_RE = /@usecase\s+([\w.-]+)/g;
const UNOWNED_KEY = '(unowned)';
const UNCATEGORIZED = '(uncategorized)';
const UNTAGGED = '(untagged)';
/** Tolerance (percentage points) below which a drop versus the baseline is not a regression. */
export const BASELINE_TOLERANCE = 0.05;

export interface CoverageOptions extends JourneyValidateOptions {
  /** Count only direct tags (no inheritance from enclosing declarations). */
  directOnly?: boolean;
  /** Include installed lib units (excluded by default). */
  includeLibs?: boolean;
  /** Max entries in uncovered_files lists (default 10). */
  top?: number;
  excludes?: ResolvedExcludes;
  thresholds?: EffectiveThresholds;
  baseline?: BaselineFile;
  baselinePath?: string;
}

export interface LineStats {
  total: number;
  use_case_linked: number;
  journey_linked: number;
  use_case_pct: number;
  journey_pct: number;
}

export interface DomainRow {
  items: number;
  journey_linked?: number;
  journey_pct?: number;
}

export interface UncoveredFile {
  file: string;
  unit: string;
  items: number;
  lines: number;
}

export interface CoverageRow {
  key: string;
  name: string;
  kind: string;
  path: string;
  items: number;
  declaration_items: number;
  file_items: number;
  use_case_linked: number;
  direct_use_case: number;
  inherited_use_case: number;
  journey_linked: number;
  use_case_pct: number;
  journey_pct: number;
  owned_paths_only_files: number;
  lines: LineStats;
  domains: Record<string, DomainRow>;
  uncovered_files: UncoveredFile[];
  unparsed_files: string[];
}

export interface Breach {
  scope: string;
  metric: 'use_case_pct' | 'journey_pct';
  actual: number;
  required: number;
}

export interface Regression {
  scope: string;
  metric: 'use_case_pct' | 'journey_pct';
  baseline: number;
  actual: number;
}

export interface BaselineFile {
  schema_version: 1;
  direct_only: boolean;
  /** Absent in baselines written before this field existed (treated as false). */
  include_libs?: boolean;
  use_case_pct: number;
  journey_pct: number;
  units: Record<string, { use_case_pct: number; journey_pct: number }>;
}

export interface CoverageReport {
  schema_version: 1;
  generated_at: string;
  mode: { direct_only: boolean; include_libs: boolean };
  summary: CoverageRow;
  units: CoverageRow[];
  thresholds: { use_case_pct: number | null; journey_pct: number | null; per_unit: Record<string, { use_case_pct?: number; journey_pct?: number }> };
  baseline: { path: string | null; regressions: Regression[]; notes: string[] } | null;
  breaches: Breach[];
}

interface Item {
  file: string;
  unitKey: string;
  kind: string;
  start: number;
  end: number;
  direct: string[];
  inherited: string[];
  isFile: boolean;
}

interface FileData {
  file: string;
  rel: string;
  unitKey: string;
  totalLines: number;
  items: Item[];
  unparsed: boolean;
}

// @intent Percentage rounded to one decimal; 0 items => 0 (thresholds are skipped for empty rows)
const pct = (num: number, den: number): number => (den === 0 ? 0 : Math.round((num / den) * 1000) / 10);
const rawPct = (num: number, den: number): number => (den === 0 ? 0 : (num / den) * 100);
const toPosix = (p: string): string => p.replace(/\\/g, '/');

function baseUnitKey(unit: JourneyUnit): string {
  return unit.kind === 'project' ? 'project' : unit.filterKey;
}

// @intent Row keys must be unique (rows, baseline units and per-unit thresholds are keyed by them): the plain folder key,
// except that colliding keys (two modules with the same folder name, a module named like a component, a component folder
// named `project`) are qualified: modules as `<component>/<module>`, anything still colliding by its relative path
function buildUnitKeys(units: JourneyUnit[], projectRoot: string): Map<JourneyUnit, string> {
  const groups = new Map<string, JourneyUnit[]>();
  for (const unit of units) {
    const list = groups.get(baseUnitKey(unit)) ?? [];
    list.push(unit);
    groups.set(baseUnitKey(unit), list);
  }
  const keys = new Map<JourneyUnit, string>();
  for (const [key, list] of groups) {
    for (const unit of list) {
      if (list.length === 1) keys.set(unit, key);
      else if (unit.kind === 'module' && unit.parentFilterKey) keys.set(unit, `${unit.parentFilterKey}/${unit.filterKey}`);
      else if (unit.kind === 'project') keys.set(unit, 'project');
      else keys.set(unit, toPosix(path.relative(projectRoot, unit.path)) || key);
    }
  }
  return keys;
}

// @intent Count lines in a file the way the fixture expectations do: split on \n, ignoring one trailing empty element
function countLines(content: string): number {
  if (content.length === 0) return 0;
  const parts = content.split('\n');
  return content.endsWith('\n') ? parts.length - 1 : parts.length;
}

function unionLines(ranges: Array<[number, number]>): number {
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let curStart = 0;
  let curEnd = -1;
  for (const [s, e] of sorted) {
    if (curEnd < curStart) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd + 1) {
      curEnd = Math.max(curEnd, e);
    } else {
      total += curEnd - curStart + 1;
      curStart = s;
      curEnd = e;
    }
  }
  if (curEnd >= curStart) total += curEnd - curStart + 1;
  return total;
}

// @intent Build one file's items: declarations (with direct tags and tags inherited from enclosing declarations) or a
// single file-level item; returns unparsed=true when the AST cannot parse the language
function buildFileItems(file: string, rel: string, unitKey: string, content: string): { items: Item[]; unparsed: boolean } {
  const textNames: string[] = [];
  USECASE_TEXT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = USECASE_TEXT_RE.exec(content)) !== null) textNames.push(m[1]);
  const totalLines = countLines(content);
  const fileItem = (): Item => ({ file: rel, unitKey, kind: 'file', start: 1, end: Math.max(1, totalLines), direct: [...new Set(textNames)].sort(), inherited: [], isFile: true });

  const declarations = indexFileDeclarations(file, content, { extraKinds: true });
  if (declarations === null) return { items: [fileItem()], unparsed: true };
  if (declarations.length === 0) return { items: [fileItem()], unparsed: false };

  const sorted: DeclarationRange[] = declarations.slice().sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  const stack: DeclarationRange[] = [];
  const items: Item[] = [];
  for (const decl of sorted) {
    while (stack.length > 0 && stack[stack.length - 1].endLine < decl.startLine) stack.pop();
    const inherited = new Set<string>();
    for (const ancestor of stack) {
      // strictly larger line range: declarations sharing a line (or an identical range) are siblings, not ancestors
      if (ancestor.startLine <= decl.startLine && ancestor.endLine >= decl.endLine && (ancestor.startLine < decl.startLine || ancestor.endLine > decl.endLine)) {
        for (const n of ancestor.useCaseNames ?? []) inherited.add(n);
      }
    }
    const direct = [...new Set(decl.useCaseNames ?? [])].sort();
    items.push({
      file: rel,
      unitKey,
      kind: decl.kind,
      start: decl.startLine,
      end: decl.endLine,
      direct,
      inherited: [...inherited].filter((n) => !direct.includes(n)).sort(),
      isFile: false,
    });
    stack.push(decl);
  }
  return { items, unparsed: false };
}

// @intent Compute the coverage report for a project (see the module header for the model)
export async function computeJourneysCoverage(projectRoot: string, options: CoverageOptions = {}): Promise<CoverageReport> {
  const directOnly = options.directOnly === true;
  const includeLibs = options.includeLibs === true;
  const top = options.top ?? 10;
  const excludes = options.excludes ?? DEFAULT_EXCLUDES;

  const validator = new JourneyValidator(projectRoot);
  const allUnits = await validator.getUnits();
  const records = await validator.listJourneys();
  const metas = await validator.listUnitMeta();

  // @intent An unreadable/invalid journeys file would silently under-count journey coverage: tool error instead
  const validPaths = new Set(metas.map((meta) => meta.unit.path));
  for (const unit of allUnits) {
    if (unit.kind === 'lib' && !includeLibs) continue;
    if ((await fs.pathExists(path.join(unit.path, 'thonnas-journeys.json'))) && !validPaths.has(unit.path)) {
      throw new ThonnasError(`Invalid thonnas-journeys.json in ${unit.key} (run \`thonnas journeys validate\`)`, COVERAGE_TOOL_ERROR_EXIT_CODE);
    }
  }

  const linkIndex = new UseCaseLinkIndex(records, metas);
  const recordsByName = new Map<string, JourneyRecord[]>();
  const addRecord = (name: string, record: JourneyRecord): void => {
    const list = recordsByName.get(name) ?? [];
    if (!list.includes(record)) list.push(record);
    recordsByName.set(name, list);
  };
  for (const record of records) {
    if (record.journey.status !== 'active') continue;
    for (const name of record.journey.use_case_ids) addRecord(name, record);
    for (const step of record.journey.steps ?? []) for (const name of step.use_case_ids ?? []) addRecord(name, record);
  }
  const activeRecords = records.filter((r) => r.journey.status === 'active');
  // @intent coverage-only wrapper: a journey only claims files inside its own unit (a `**` glob must not claim `../other/x.ts`)
  const ownedBy = (record: JourneyRecord, file: string): boolean => {
    const unitPath = record.unit.path.endsWith(path.sep) ? record.unit.path : record.unit.path + path.sep;
    return (file === record.unit.path || file.startsWith(unitPath)) && matchesOwnedPaths(record, file);
  };

  const candidates = allUnits.filter((u) => includeLibs || u.kind !== 'lib').sort((a, b) => b.path.length - a.path.length);
  const unitKeys = buildUnitKeys(candidates, projectRoot);
  const unitKeyOf = (unit: JourneyUnit): string => unitKeys.get(unit) ?? baseUnitKey(unit);

  // @intent a mistyped per-unit threshold key would silently enforce nothing: tool error instead
  for (const key of Object.keys(options.thresholds?.per_unit ?? {})) {
    if (![...unitKeys.values()].includes(key)) {
      throw new ThonnasError(`thresholds.per_unit key "${key}" matches no unit (known: ${[...unitKeys.values()].sort().join(', ')})`, COVERAGE_TOOL_ERROR_EXIT_CODE);
    }
  }
  const ownerOf = (file: string): JourneyUnit | undefined =>
    candidates.find((u) => file === u.path || file.startsWith(u.path.endsWith(path.sep) ? u.path : u.path + path.sep));

  // one listing pass over the project root (plus lib dirs, which live under a skipped dot-directory), de-duplicated
  const listOptions = { extraExcludeDirs: excludes.dirs, extraExcludeSuffixes: excludes.suffixes };
  const listed = new Set<string>(await listUnitSourceFiles(projectRoot, listOptions));
  if (includeLibs) {
    for (const unit of candidates.filter((u) => u.kind === 'lib')) {
      for (const f of await listUnitSourceFiles(unit.path, listOptions)) listed.add(f);
    }
  }
  const files = [...listed]
    .filter((f) => !excludes.globs.some((glob) => nameMatchesGlob(toPosix(path.relative(projectRoot, f)), glob)))
    .sort();

  const fileData: FileData[] = [];
  for (const file of files) {
    let content: string;
    try {
      content = await fs.readFile(file, 'utf8');
    } catch {
      continue;
    }
    const owner = ownerOf(file);
    const unitKey = owner ? unitKeyOf(owner) : UNOWNED_KEY;
    const rel = toPosix(path.relative(projectRoot, file));
    const { items, unparsed } = buildFileItems(file, rel, unitKey, content);
    fileData.push({ file, rel, unitKey, totalLines: countLines(content), items, unparsed });
  }

  const namesOf = (item: Item): string[] => (directOnly ? item.direct : [...item.direct, ...item.inherited]);
  const ucLinked = (item: Item): boolean => namesOf(item).length > 0;
  const nameJourneyLinked = (name: string, file: string): boolean => (recordsByName.get(name) ?? []).some((record) => ownedBy(record, file));
  const journeyLinked = (item: Item, file: string): boolean => namesOf(item).some((name) => nameJourneyLinked(name, file));

  const buildRow = (key: string, name: string, kind: string, rowPath: string, data: FileData[]): CoverageRow => {
    let items = 0, declarationItems = 0, fileItems = 0, direct = 0, inheritedOnly = 0, journey = 0, ownedOnly = 0;
    let linesTotal = 0, ucLines = 0, jLines = 0;
    const domains: Record<string, DomainRow> = {};
    const uncovered: UncoveredFile[] = [];
    const unparsedFiles: string[] = [];
    for (const f of data) {
      if (f.unparsed) unparsedFiles.push(f.rel);
      const ucRanges: Array<[number, number]> = [];
      const jRanges: Array<[number, number]> = [];
      let fileJourneyLinked = false;
      let uncoveredItems = 0;
      for (const item of f.items) {
        items += 1;
        if (item.isFile) fileItems += 1; else declarationItems += 1;
        const linked = ucLinked(item);
        const jl = linked && journeyLinked(item, f.file);
        if (linked) {
          if (item.direct.length > 0) direct += 1; else inheritedOnly += 1;
          ucRanges.push([item.start, item.end]);
          // each domain is credited with journey linkage only through its OWN names
          const perDomain = new Map<string, boolean>();
          for (const n of namesOf(item)) {
            const d = linkIndex.domainOf(n) ?? UNCATEGORIZED;
            perDomain.set(d, (perDomain.get(d) ?? false) || nameJourneyLinked(n, f.file));
          }
          const known = [...perDomain.keys()].filter((d) => d !== UNCATEGORIZED);
          for (const d of known.length > 0 ? known : [UNCATEGORIZED]) {
            const row = (domains[d] ??= { items: 0, journey_linked: 0 });
            row.items += 1;
            if (perDomain.get(d)) row.journey_linked = (row.journey_linked ?? 0) + 1;
          }
        } else {
          uncoveredItems += 1;
          const row = (domains[UNTAGGED] ??= { items: 0 });
          row.items += 1;
        }
        if (jl) {
          journey += 1;
          fileJourneyLinked = true;
          jRanges.push([item.start, item.end]);
        }
      }
      const fileUc = Math.min(unionLines(ucRanges), f.totalLines);
      const fileJ = Math.min(unionLines(jRanges), f.totalLines);
      linesTotal += f.totalLines;
      ucLines += fileUc;
      jLines += fileJ;
      if (!fileJourneyLinked && activeRecords.some((r) => ownedBy(r, f.file))) ownedOnly += 1;
      if (uncoveredItems > 0) uncovered.push({ file: f.rel, unit: key, items: uncoveredItems, lines: f.totalLines - fileUc });
    }
    for (const row of Object.values(domains)) {
      if (row.journey_linked !== undefined) row.journey_pct = pct(row.journey_linked, row.items);
    }
    const orderedDomains: Record<string, DomainRow> = {};
    for (const d of Object.keys(domains).sort((a, b) => {
      const rank = (x: string) => (x === UNTAGGED ? 2 : x === UNCATEGORIZED ? 1 : 0);
      return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
    })) orderedDomains[d] = domains[d];
    uncovered.sort((a, b) => b.items - a.items || b.lines - a.lines || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    const linked = direct + inheritedOnly;
    return {
      key, name, kind, path: rowPath,
      items, declaration_items: declarationItems, file_items: fileItems,
      use_case_linked: linked, direct_use_case: direct, inherited_use_case: inheritedOnly, journey_linked: journey,
      use_case_pct: pct(linked, items), journey_pct: pct(journey, items),
      owned_paths_only_files: ownedOnly,
      lines: { total: linesTotal, use_case_linked: ucLines, journey_linked: jLines, use_case_pct: pct(ucLines, linesTotal), journey_pct: pct(jLines, linesTotal) },
      domains: orderedDomains,
      uncovered_files: uncovered.slice(0, top),
      unparsed_files: unparsedFiles.sort(),
    };
  };

  // rows: one per reported unit (scope applied AFTER assignment), plus (unowned) when unscoped
  const scoped = validator.scopeUnits(allUnits, options).filter((u) => includeLibs || u.kind !== 'lib');
  const scopedKeys = new Set(scoped.map(unitKeyOf));
  const hasScope = Boolean(options.componentKey || options.moduleKey || options.libKey);
  const rowsUnits: CoverageRow[] = [];
  for (const unit of scoped.slice().sort((a, b) => (unitKeyOf(a) < unitKeyOf(b) ? -1 : 1))) {
    const key = unitKeyOf(unit);
    const rel = toPosix(path.relative(projectRoot, unit.path)) || '.';
    rowsUnits.push(buildRow(key, unit.key, unit.kind, rel, fileData.filter((f) => f.unitKey === key)));
  }
  const unownedData = fileData.filter((f) => f.unitKey === UNOWNED_KEY);
  if (!hasScope && unownedData.length > 0) rowsUnits.push(buildRow(UNOWNED_KEY, UNOWNED_KEY, 'unowned', '.', unownedData));
  const reportedData = fileData.filter((f) => scopedKeys.has(f.unitKey) || (!hasScope && f.unitKey === UNOWNED_KEY));
  const summary = buildRow('project-wide', path.basename(projectRoot), 'summary', '.', reportedData);
  // summary uncovered list: attribute each file to its own unit key
  summary.uncovered_files = (() => {
    const all: UncoveredFile[] = [];
    for (const row of rowsUnits) all.push(...row.uncovered_files);
    all.sort((a, b) => b.items - a.items || b.lines - a.lines || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    return all.slice(0, top);
  })();

  // thresholds
  const thresholds = options.thresholds ?? { per_unit: {} };
  const breaches: Breach[] = [];
  const checkRow = (scope: string, row: CoverageRow, req: { use_case_pct?: number; journey_pct?: number }): void => {
    if (row.items === 0) return;
    const actualUc = rawPct(row.use_case_linked, row.items);
    const actualJ = rawPct(row.journey_linked, row.items);
    const two = (n: number): number => Math.round(n * 100) / 100;
    if (req.use_case_pct !== undefined && actualUc + 1e-9 < req.use_case_pct) breaches.push({ scope, metric: 'use_case_pct', actual: two(actualUc), required: req.use_case_pct });
    if (req.journey_pct !== undefined && actualJ + 1e-9 < req.journey_pct) breaches.push({ scope, metric: 'journey_pct', actual: two(actualJ), required: req.journey_pct });
  };
  checkRow('project', summary, { use_case_pct: thresholds.use_case_pct, journey_pct: thresholds.journey_pct });
  for (const row of rowsUnits) {
    const req = thresholds.per_unit[row.key];
    if (req) checkRow(`unit:${row.key}`, row, req);
  }

  // baseline
  let baselineSection: CoverageReport['baseline'] = null;
  if (options.baseline) {
    const regressions: Regression[] = [];
    const notes: string[] = [];
    const base = options.baseline;
    if (base.direct_only !== directOnly) {
      notes.push(`baseline was written with direct_only=${base.direct_only}; current run uses direct_only=${directOnly}: comparison skipped`);
    } else if ((base.include_libs ?? false) !== includeLibs) {
      notes.push(`baseline was written with include_libs=${base.include_libs ?? false}; current run uses include_libs=${includeLibs}: comparison skipped`);
    } else {
      const compare = (scope: string, row: CoverageRow, b: { use_case_pct: number; journey_pct: number }): void => {
        if (row.items === 0) return;
        const cur = { use_case_pct: rawPct(row.use_case_linked, row.items), journey_pct: rawPct(row.journey_linked, row.items) };
        for (const metric of ['use_case_pct', 'journey_pct'] as const) {
          if (cur[metric] < b[metric] - BASELINE_TOLERANCE) regressions.push({ scope, metric, baseline: Math.round(b[metric] * 10) / 10, actual: Math.round(cur[metric] * 10) / 10 });
        }
      };
      if (hasScope) notes.push('scoped run: the project-wide comparison is skipped (only the reported units are compared)');
      else compare('project', summary, base);
      const rowKeys = new Set(rowsUnits.map((r) => r.key));
      for (const row of rowsUnits) {
        const b = base.units[row.key];
        if (b) compare(`unit:${row.key}`, row, b);
        else notes.push(`unit ${row.key} is new since the baseline (no comparison)`);
      }
      for (const key of Object.keys(base.units).sort()) {
        if (!rowKeys.has(key) && !hasScope) notes.push(`unit ${key} from the baseline is no longer present`);
      }
    }
    baselineSection = { path: options.baselinePath ?? null, regressions, notes };
  }

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    mode: { direct_only: directOnly, include_libs: includeLibs },
    summary,
    units: rowsUnits,
    thresholds: {
      use_case_pct: thresholds.use_case_pct ?? null,
      journey_pct: thresholds.journey_pct ?? null,
      per_unit: thresholds.per_unit,
    },
    baseline: baselineSection,
    breaches,
  };
}

// @intent Snapshot the current figures (unrounded) as a baseline file
export function buildBaseline(report: CoverageReport, raw: { summary: { use_case: number; journey: number }; units: Record<string, { use_case: number; journey: number }> }): BaselineFile {
  const units: BaselineFile['units'] = {};
  for (const key of Object.keys(raw.units).sort()) units[key] = { use_case_pct: raw.units[key].use_case, journey_pct: raw.units[key].journey };
  return { schema_version: 1, direct_only: report.mode.direct_only, include_libs: report.mode.include_libs, use_case_pct: raw.summary.use_case, journey_pct: raw.summary.journey, units };
}

// @intent Unrounded percentages per row, for baselines (JSON output is rounded to one decimal)
export function rawFigures(report: CoverageReport): { summary: { use_case: number; journey: number }; units: Record<string, { use_case: number; journey: number }> } {
  const fig = (row: CoverageRow) => ({ use_case: rawPct(row.use_case_linked, row.items), journey: rawPct(row.journey_linked, row.items) });
  const units: Record<string, { use_case: number; journey: number }> = {};
  for (const row of report.units) units[row.key] = fig(row);
  return { summary: fig(report.summary), units };
}

// @intent Read a baseline file; anything unreadable or malformed is a tool error (exit 11)
export async function readBaseline(file: string): Promise<BaselineFile> {
  let raw: unknown;
  try {
    raw = await fs.readJson(file);
  } catch (error) {
    throw new ThonnasError(`Cannot read baseline ${file}: ${(error as Error).message}`, COVERAGE_TOOL_ERROR_EXIT_CODE);
  }
  const b = raw as Partial<BaselineFile> | null;
  if (!b || b.schema_version !== 1 || typeof b.use_case_pct !== 'number' || typeof b.journey_pct !== 'number' || typeof b.units !== 'object' || b.units === null || typeof b.direct_only !== 'boolean') {
    throw new ThonnasError(`Invalid baseline file ${file} (expected schema_version 1 with use_case_pct, journey_pct, direct_only, units)`, COVERAGE_TOOL_ERROR_EXIT_CODE);
  }
  return b as BaselineFile;
}


