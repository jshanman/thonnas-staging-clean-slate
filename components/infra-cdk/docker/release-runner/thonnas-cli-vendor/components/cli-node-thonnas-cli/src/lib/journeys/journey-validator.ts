/**
 * JourneyValidator — cross-project journey checks
 *
 * Complements PackageValidator's single-manifest `thonnas-journeys-schema` rule (schema shape
 * only) with checks that genuinely require comparing journeys *across* multiple
 * components/modules/libs at once: dead journeys (a journey's declared `use_case_ids` with zero
 * matching `@usecase` code annotations anywhere in the unit) and AC-4.2 placement-demotion.
 * PackageValidator.validate(componentPath)'s single-component signature can't express either of
 * these, so they live here instead of being bolted onto that class.
 *
 * @intent `use_case_ids` entries are real architecture-thonnas UseCase Names — the same ones
 * carried by `@usecase {Name}@{version} [{uuid}]` traceability annotations (see
 * architecture-essentials.md). Matching is by bare Name only: version/uuid are ignored, since a
 * journey reference shouldn't churn every time a UseCase bumps version, and uuid is optional in
 * the underlying convention anyway. There used to be a separate `@use-case <id>` tag matched
 * against each journey's own `.id` — dropped in favor of reusing `@usecase` directly, since
 * `@usecase` already serves this traceability purpose and a parallel tag was pure duplication.
 *
 * @usecase JourneyValidation@1.0.0
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { PackageValidator } from '../package-validator';
import { discoverComponents, discoverModules, discoverLibs } from '../discovery';
import {
  Journey,
  JourneySchemaParseResult,
  parseJourneysFile,
  normalizeFeatureMember,
  FEATURE_KEY_GRAMMAR_MESSAGE,
} from './journey-schema';
import { UseCaseLinkIndex, UnitMeta } from './use-case-link-index';
import { listUnitSourceFiles } from './source-files';

export interface JourneyUnit {
  /** Unit kind, for reporting. 'project' (Phase 6) is a synthetic unit for a
   * project-root-level thonnas-journeys.json, matching journey.scope === 'project' — this
   * closes a gap that existed since Phase 1: 'project' was always a valid schema scope value,
   * but nothing ever discovered a unit for it until now. */
  kind: 'component' | 'module' | 'lib' | 'project';
  /** Human-readable key (component/module/lib/project name) */
  key: string;
  /** Absolute path to the unit's root directory */
  path: string;
  /** Folder basename — used for --component/--module/--lib scoping, same convention as build */
  filterKey: string;
  /** For modules: the owning component's folder basename */
  parentFilterKey?: string;
}

export interface JourneyRecord {
  journey: Journey;
  unit: JourneyUnit;
}

interface LoadedJourneys {
  raw: unknown;
  parsed: JourneySchemaParseResult;
}

export interface JourneyFinding {
  category:
    | 'schema'
    | 'dead-journey'
    | 'placement'
    | 'missing-e2e'
    // FEAT-001 P2 feature-member checks (AC-14.1, AC-14.2, AC-14.3)
    | 'feature-key-grammar'
    | 'step-feature-not-in-journey'
    | 'feature-default-conflict'
    // FEAT-015 step-level use cases and domains
    | 'dead-step'
    | 'step-use-case-not-in-journey'
    | 'duplicate-step-use-case'
    | 'use-case-domain-conflict'
    | 'domains-outside-project-scope'
    | 'unknown-domain'
    | 'journey-use-case-unused-by-steps';
  /** Absent means error (so every pre-FEAT-015 finding serializes unchanged); warnings never fail validation. */
  severity?: 'error' | 'warning';
  message: string;
  file?: string;
  journeyId?: string;
  /** Set when the finding is about one step of the journey (feature checks). */
  stepId?: string;
  /** For pair findings (`feature-default-conflict`): the other journey of the pair and its journeys file. */
  relatedJourneyId?: string;
  relatedFile?: string;
}

// @intent Fixed .e2e.sh extension, not a wildcard (Phase 6 task-planning decision) — thonnas-cli
// shells out to the script the same way build-orchestrator.ts already does for scripts/*.sh;
// the script itself calls whatever test framework the unit actually uses. 'project'-scope units
// resolve under a project/tests/e2e/ subpath instead of test/e2e/ — everything else (unit.path,
// the journeys/ nesting) is identical, since unit.path for a 'project' unit is already the
// project root.
export function resolveE2ESpecPath(unit: JourneyUnit, journeyId: string): string {
  const fileName = `${journeyId}.e2e.sh`;
  if (unit.kind === 'project') {
    return path.join(unit.path, 'project', 'tests', 'e2e', 'journeys', fileName);
  }
  return path.join(unit.path, 'test', 'e2e', 'journeys', fileName);
}

// @intent FEAT-001 AC-14.1 — turn a Zod path like `journeys.2.features.1` or `journeys.0.steps.3.feature` into ids
const FEATURE_MEMBER_PATH_RE = /^journeys\.(\d+)\.features\.(\d+)(?:\.key)?$/;
const STEP_FEATURE_PATH_RE = /^journeys\.(\d+)\.steps\.(\d+)\.feature$/;

// @intent FEAT-001 AC-14.1 — report feature-key grammar violations with journey (and step) ids; other schema issues stay `schema`
export function classifyFeatureGrammarIssues(
  raw: unknown,
  issues: Array<{ path: string; message: string }>,
  unit: JourneyUnit,
  file: string,
): { grammar: JourneyFinding[]; grammarPaths: Set<string> } {
  const grammar: JourneyFinding[] = [];
  const grammarPaths = new Set<string>();
  const journeys = Array.isArray((raw as { journeys?: unknown[] } | null)?.journeys)
    ? ((raw as { journeys: unknown[] }).journeys as Array<Record<string, unknown>>)
    : [];
  const idAt = (i: number): string => String(journeys[i]?.id ?? `journeys[${i}]`);
  for (const issue of issues) {
    if (issue.message !== FEATURE_KEY_GRAMMAR_MESSAGE) continue;
    let m = FEATURE_MEMBER_PATH_RE.exec(issue.path);
    if (m) {
      const j = Number(m[1]);
      const members = (journeys[j]?.features as unknown[] | undefined) ?? [];
      const member = members[Number(m[2])];
      const value = typeof member === 'string' ? member : (member as { key?: unknown } | undefined)?.key;
      grammar.push({
        category: 'feature-key-grammar',
        journeyId: idAt(j),
        message: `[${unit.key}] Journey "${idAt(j)}": feature key "${String(value)}" does not match the feature key grammar.`,
        file,
      });
      grammarPaths.add(issue.path);
      continue;
    }
    m = STEP_FEATURE_PATH_RE.exec(issue.path);
    if (m) {
      const j = Number(m[1]);
      const steps = (journeys[j]?.steps as Array<Record<string, unknown>> | undefined) ?? [];
      const step = steps[Number(m[2])];
      const stepId = String(step?.id ?? `steps[${m[2]}]`);
      grammar.push({
        category: 'feature-key-grammar',
        journeyId: idAt(j),
        stepId,
        message: `[${unit.key}] Journey "${idAt(j)}" (step "${stepId}"): feature key "${String(step?.feature)}" does not match the feature key grammar.`,
        file,
      });
      grammarPaths.add(issue.path);
    }
  }
  return { grammar, grammarPaths };
}

// @intent FEAT-001 AC-14.2 — every `step.feature` must be listed in the same journey's `features[]`
export function checkStepFeatures(journeys: JourneyRecord[]): JourneyFinding[] {
  const findings: JourneyFinding[] = [];
  for (const { journey, unit } of journeys) {
    const declared = new Set((journey.features ?? []).map((m) => normalizeFeatureMember(m).key));
    for (const step of journey.steps ?? []) {
      if (step.feature === undefined || declared.has(step.feature)) continue;
      findings.push({
        category: 'step-feature-not-in-journey',
        journeyId: journey.id,
        stepId: step.id,
        message:
          `[${unit.key}] Journey "${journey.id}" step "${step.id}" references feature "${step.feature}" ` +
          `which is not listed in the journey's features[] (AC-14.2).`,
        file: path.join(unit.path, 'thonnas-journeys.json'),
      });
    }
  }
  return findings;
}

// @intent FEAT-015 AC-1.3/AC-1.5 — step `use_case_ids` must be a subset of the journey's, without duplicates; warn when every
// step declares ids yet a journey-level id is used by no step
// @usecase JourneyStepLinkage@1.0.0
export function checkStepUseCases(journeys: JourneyRecord[]): JourneyFinding[] {
  const findings: JourneyFinding[] = [];
  for (const { journey, unit } of journeys) {
    const file = path.join(unit.path, 'thonnas-journeys.json');
    const journeyIds = new Set(journey.use_case_ids);
    const stepsDeclaring = (journey.steps ?? []).filter((s) => s.use_case_ids !== undefined);
    for (const step of stepsDeclaring) {
      const seen = new Set<string>();
      for (const id of step.use_case_ids ?? []) {
        if (seen.has(id)) {
          findings.push({
            category: 'duplicate-step-use-case',
            journeyId: journey.id,
            stepId: step.id,
            message: `[${unit.key}] Journey "${journey.id}" step "${step.id}" lists use_case_id "${id}" more than once.`,
            file,
          });
        }
        seen.add(id);
        if (!journeyIds.has(id)) {
          findings.push({
            category: 'step-use-case-not-in-journey',
            journeyId: journey.id,
            stepId: step.id,
            message:
              `[${unit.key}] Journey "${journey.id}" step "${step.id}" references use_case_id "${id}" ` +
              `which is not listed in the journey's use_case_ids.`,
            file,
          });
        }
      }
    }
    const everyStepLinked =
      (journey.steps ?? []).length > 0 && (journey.steps ?? []).every((s) => (s.use_case_ids ?? []).length > 0);
    if (everyStepLinked) {
      const used = new Set((journey.steps ?? []).flatMap((s) => s.use_case_ids ?? []));
      for (const id of journey.use_case_ids) {
        if (used.has(id)) continue;
        findings.push({
          category: 'journey-use-case-unused-by-steps',
          severity: 'warning',
          journeyId: journey.id,
          message:
            `[${unit.key}] Journey "${journey.id}" lists use_case_id "${id}" but no step references it ` +
            `although every step declares use_case_ids.`,
          file,
        });
      }
    }
  }
  return findings;
}

// @intent FEAT-015 AC-1.4 — an active journey's step id that has zero `@usecase` references is a dead step. The same name is
// also a journey-level id (subset rule), so the dead-journey finding for it is suppressed in favor of this more specific one
// (see checkDeadJourneys); project-wide scan scope is identical to dead-journey
// @usecase JourneyStepLinkage@1.0.0
export function checkDeadSteps(journeys: JourneyRecord[], annotationNames: Map<string, string[]>): JourneyFinding[] {
  const findings: JourneyFinding[] = [];
  for (const { journey, unit } of journeys) {
    if (journey.status !== 'active') continue;
    const journeyIds = new Set(journey.use_case_ids);
    for (const step of journey.steps ?? []) {
      for (const id of step.use_case_ids ?? []) {
        // Not a journey-level id: reported as step-use-case-not-in-journey only
        if (!journeyIds.has(id)) continue;
        if ((annotationNames.get(id) ?? []).length > 0) continue;
        findings.push({
          category: 'dead-step',
          journeyId: journey.id,
          stepId: step.id,
          message:
            `[${unit.key}] Journey "${journey.id}" step "${step.id}" declares use_case_id "${id}" but ` +
            `has zero @usecase code references for it.`,
          file: path.join(unit.path, 'thonnas-journeys.json'),
        });
      }
    }
  }
  return findings;
}

// @intent FEAT-015 AC-5.2 — a UseCase has at most one domain across all loaded units; `domains` is legal only in the
// project-scope file; with an allow-list, an unknown domain is a warning
// @usecase JourneyDomain@1.0.0
export function checkDomains(metas: UnitMeta[], allowList: string[] | undefined): JourneyFinding[] {
  const findings: JourneyFinding[] = [];
  const index = new UseCaseLinkIndex([], metas);
  for (const conflict of index.domainConflicts()) {
    const summary = conflict.declarations.map((d) => `"${d.domain}" in ${d.unitKey}`).join(', ');
    findings.push({
      category: 'use-case-domain-conflict',
      message: `UseCase "${conflict.name}" is declared with more than one domain: ${summary}.`,
      file: conflict.declarations[1]?.file,
    });
  }
  for (const meta of metas) {
    const file = path.join(meta.unit.path, 'thonnas-journeys.json');
    if (meta.domains !== undefined && meta.unit.kind !== 'project') {
      findings.push({
        category: 'domains-outside-project-scope',
        message: `[${meta.unit.key}] "domains" allow-list is only allowed in the project-scope thonnas-journeys.json.`,
        file,
      });
    }
    if (allowList !== undefined && allowList.length > 0) {
      for (const name of Object.keys(meta.useCases).sort()) {
        const domain = meta.useCases[name].domain;
        if (allowList.includes(domain)) continue;
        findings.push({
          category: 'unknown-domain',
          severity: 'warning',
          message: `[${meta.unit.key}] UseCase "${name}" has domain "${domain}" which is not in the project's domains allow-list.`,
          file,
        });
      }
    }
  }
  return findings;
}

// @intent FEAT-001 AC-14.3 / AC-7.3 — a key's explicit `default_enabled` must agree across every reachable journey; same
// rule and wording as `loadFeatureRegistry` in @thonnas/contracts (bare references and omitted defaults never conflict)
export function checkFeatureDefaultConflicts(journeys: JourneyRecord[]): JourneyFinding[] {
  const findings: JourneyFinding[] = [];
  const first = new Map<string, { journey: Journey; unit: JourneyUnit; value: boolean }>();
  for (const { journey, unit } of journeys) {
    for (const member of journey.features ?? []) {
      const { key, default_enabled } = normalizeFeatureMember(member);
      if (default_enabled === undefined) continue;
      const seen = first.get(key);
      if (!seen) {
        first.set(key, { journey, unit, value: default_enabled });
        continue;
      }
      if (seen.value === default_enabled) continue;
      // Same wording as loadFeatureRegistry's RangeError in @thonnas/contracts, plus the unit keys
      findings.push({
        category: 'feature-default-conflict',
        journeyId: journey.id,
        relatedJourneyId: seen.journey.id,
        relatedFile: path.join(seen.unit.path, 'thonnas-journeys.json'),
        message:
          `Feature "${key}" declares default_enabled=${String(seen.value)} on journey "${seen.journey.id}" [${seen.unit.key}] ` +
          `but default_enabled=${String(default_enabled)} on journey "${journey.id}" [${unit.key}]; the values must agree (AC-14.3)`,
        file: path.join(unit.path, 'thonnas-journeys.json'),
      });
    }
  }
  return findings;
}

export interface JourneyValidationResult {
  valid: boolean;
  findings: JourneyFinding[];
  journeys: JourneyRecord[];
}

export interface JourneyValidateOptions {
  /** Scope to a single component (folder basename), same semantics as `thonnas build --component` */
  componentKey?: string;
  /** Scope to a single module key within the resolved component scope */
  moduleKey?: string;
  /** Scope to a single installed lib key under .thonnas/libs */
  libKey?: string;
}

const USECASE_ANNOTATION_RE = /@usecase\s+([\w.-]+)/g;
// @intent Test fixtures legitimately contain literal "@usecase <name>" strings that aren't real
// production annotations (confirmed by dogfooding this scanner against this repo) — exclude them

// @intent Cross-project journey checks that PackageValidator's single-component scope can't express
export class JourneyValidator {
  private readonly packageValidator = new PackageValidator();
  private unitsCache?: Promise<JourneyUnit[]>;

  constructor(private readonly projectRoot: string = process.cwd()) {}

  // @intent FEAT-015 — public scope filter over an already-fetched unit list (journeys coverage assigns files using the
  // FULL unit list, then applies --component/--module/--lib only to the rows it reports); same semantics as validate()
  scopeUnits(units: JourneyUnit[], options: JourneyValidateOptions = {}): JourneyUnit[] {
    return this.applyScope(units, options);
  }

  // @intent Public accessor for the full discovered-unit list (US-9: journeys-impact-handler-
  // registry.ts needs this too, independent of which units declared journeys) — memoized per
  // instance so a caller that also calls listJourneys()/validate() on the SAME instance doesn't
  // trigger a second full discoverComponents/discoverModules/discoverLibs pass (same category
  // of bug as Phase 1's F-014/Phase 3's F-026, found during Phase 4's own code review)
  async getUnits(): Promise<JourneyUnit[]> {
    return this.discoverUnits();
  }

  // @intent Lightweight entrypoint for callers that only need the journey list (e.g.
  // journeys-impact) — does not run schema validation or the cross-project checks, unlike
  // validate(). Avoids repeating the Phase 1 F-014 mistake of running more work than needed.
  async listJourneys(options: JourneyValidateOptions = {}): Promise<JourneyRecord[]> {
    const units = this.applyScope(await this.discoverUnits(), options);
    const journeys: JourneyRecord[] = [];
    for (const unit of units) {
      for (const journey of this.journeysOf(await this.loadUnit(unit))) {
        journeys.push({ journey, unit });
      }
    }
    return journeys;
  }

  // @intent Public entrypoint: discover every unit (optionally scoped), validate schema, then
  // run cross-project checks — scoping mirrors `thonnas build`'s --component/--module/--lib
  async validate(options: JourneyValidateOptions = {}): Promise<JourneyValidationResult> {
    const units = this.applyScope(await this.discoverUnits(), options);
    const findings: JourneyFinding[] = [];
    const journeys: JourneyRecord[] = [];
    const metas: UnitMeta[] = [];

    for (const unit of units) {
      // @intent Read and parse each unit's journeys file once per validate() (FEAT-001 P2 review F-004)
      const loaded = await this.loadUnit(unit);
      findings.push(...(await this.validateUnitSchema(unit, loaded)));
      for (const journey of this.journeysOf(loaded)) {
        journeys.push({ journey, unit });
      }
      if (loaded?.parsed.valid) {
        metas.push({ unit, useCases: loaded.parsed.useCases, domains: loaded.parsed.domains });
      }
    }

    findings.push(...this.checkPlacement(journeys, units));
    findings.push(...checkStepFeatures(journeys));
    findings.push(...checkFeatureDefaultConflicts(journeys));
    // @intent FEAT-015 — step-level use case and domain checks (additive; no-ops for files without the new fields)
    findings.push(...checkStepUseCases(journeys));
    findings.push(...checkDomains(metas, await this.projectAllowList()));

    const annotationNames = await this.collectUseCaseAnnotations(units);
    findings.push(...this.checkDeadJourneys(journeys, annotationNames));
    findings.push(...checkDeadSteps(journeys, annotationNames));
    findings.push(...(await this.checkMissingE2ECoverage(journeys)));

    // @intent FEAT-015 — warnings never fail validation; only error findings (severity absent/'error') do
    return { valid: findings.every((f) => f.severity === 'warning'), findings, journeys };
  }

  // @intent FEAT-015 — per-unit file-level metadata (use_cases map, domains allow-list) for every scoped unit, including
  // units whose journeys are filtered out; JourneyRecord/listJourneys() stay unchanged for existing consumers
  async listUnitMeta(options: JourneyValidateOptions = {}): Promise<UnitMeta[]> {
    const units = this.applyScope(await this.discoverUnits(), options);
    const metas: UnitMeta[] = [];
    for (const unit of units) {
      const loaded = await this.loadUnit(unit);
      if (loaded?.parsed.valid) {
        metas.push({ unit, useCases: loaded.parsed.useCases, domains: loaded.parsed.domains });
      }
    }
    return metas;
  }

  // @intent FEAT-015 — shared name -> journeys/steps/domain index (design A7)
  async buildLinkIndex(options: JourneyValidateOptions = {}): Promise<UseCaseLinkIndex> {
    return new UseCaseLinkIndex(await this.listJourneys(options), await this.listUnitMeta(options));
  }

  // @intent FEAT-015 — the project-scope file's `domains` allow-list, read even when --component/--module scopes it out
  private async projectAllowList(): Promise<string[] | undefined> {
    const project = (await this.discoverUnits()).find((u) => u.kind === 'project');
    if (!project) return undefined;
    const loaded = await this.loadUnit(project);
    return loaded?.parsed.valid ? loaded.parsed.domains : undefined;
  }

  // @intent Reuse PackageValidator's thonnas-journeys-schema rule per unit (AC-5.1) via
  // runRule(), not the full validate() — running every other registered rule (README,
  // marketplace-docs, wiring-guide, ...) per unit would be wasted I/O and would surface those
  // rules' unrelated warnings as noise in this command's output (confirmed by dogfooding)
  private async validateUnitSchema(unit: JourneyUnit, loaded: LoadedJourneys | undefined): Promise<JourneyFinding[]> {
    const result = await this.packageValidator.runRule('thonnas-journeys-schema', unit.path);
    if (result.errors.length === 0) return [];
    // @intent FEAT-001 AC-14.1 — the rule only hands back "<path>: <message>" strings, so use the already-parsed Zod issues
    // to report feature-key grammar violations with journey/step ids instead of a bare schema finding
    const journeysPath = path.join(unit.path, 'thonnas-journeys.json');
    const { grammar, grammarPaths } = loaded
      ? classifyFeatureGrammarIssues(loaded.raw, loaded.parsed.issues, unit, journeysPath)
      : { grammar: [] as JourneyFinding[], grammarPaths: new Set<string>() };
    // The rule formats each issue as `${path}: ${message}`; drop exactly the grammar issues we re-reported above
    const grammarRuleMessages = new Set([...grammarPaths].map((p) => `${p}: ${FEATURE_KEY_GRAMMAR_MESSAGE}`));
    const schema = result.errors
      .filter((e) => !grammarRuleMessages.has(e.message))
      .map((e) => ({
        category: 'schema' as const,
        message: `[${unit.key}] ${e.message}`,
        file: e.file,
      }));
    return [...schema, ...grammar];
  }

  // @intent Read + parse a unit's thonnas-journeys.json once; undefined when absent or not JSON (the schema rule reports that)
  private async loadUnit(unit: JourneyUnit): Promise<LoadedJourneys | undefined> {
    const journeysPath = path.join(unit.path, 'thonnas-journeys.json');
    if (!(await fs.pathExists(journeysPath))) return undefined;
    try {
      const raw: unknown = await fs.readJson(journeysPath);
      return { raw, parsed: parseJourneysFile(raw) };
    } catch {
      return undefined;
    }
  }

  private journeysOf(loaded: LoadedJourneys | undefined): Journey[] {
    return loaded?.parsed.valid ? loaded.parsed.journeys : [];
  }

  // @intent Discover every component/module/lib via the existing discovery.ts primitives — no
  // parallel discovery mechanism, per the cli-node-thonnas-cli architecture review. Memoized
  // per instance: a caller invoking this (directly via getUnits(), or indirectly via
  // listJourneys()/validate()) more than once on the SAME instance only scans the filesystem
  // once (US-9's hook registry needs this list too).
  private async discoverUnits(): Promise<JourneyUnit[]> {
    if (!this.unitsCache) {
      this.unitsCache = this.discoverUnitsUncached();
    }
    return this.unitsCache;
  }

  private async discoverUnitsUncached(): Promise<JourneyUnit[]> {
    const units: JourneyUnit[] = [];
    const components = await discoverComponents(this.projectRoot);
    for (const component of components) {
      const componentFilterKey = path.basename(component.path);
      units.push({
        kind: 'component',
        key: component.name,
        path: component.path,
        filterKey: componentFilterKey,
      });
      const modules = await discoverModules(component);
      for (const module of modules) {
        units.push({
          kind: 'module',
          key: module.name,
          path: module.path,
          filterKey: path.basename(module.path),
          parentFilterKey: componentFilterKey,
        });
      }
    }
    const libs = await discoverLibs(this.projectRoot);
    for (const lib of libs) {
      units.push({ kind: 'lib', key: lib.key, path: lib.path, filterKey: lib.key });
    }
    // @intent Phase 6 — a project-root thonnas-journeys.json (journey.scope === 'project') was
    // declarable since Phase 1 but never discoverable by any journey command, since nothing
    // ever checked the project root itself, only components/modules/libs nested beneath it.
    // Fixed here (not as a command-local workaround in `thonnas test e2e`) so journeys
    // validate/impact benefit too, not just the new command.
    if (await fs.pathExists(path.join(this.projectRoot, 'thonnas-journeys.json'))) {
      units.push({
        kind: 'project',
        key: path.basename(this.projectRoot),
        path: this.projectRoot,
        filterKey: '__project__',
      });
    }
    return units;
  }

  // @intent Scope discovered units by --component/--module/--lib, same semantics as `thonnas build`
  private applyScope(units: JourneyUnit[], options: JourneyValidateOptions): JourneyUnit[] {
    if (options.libKey) {
      return units.filter((u) => u.kind === 'lib' && u.filterKey === options.libKey);
    }
    let scoped = units;
    if (options.componentKey) {
      scoped = scoped.filter(
        (u) => u.kind !== 'component' || u.filterKey === options.componentKey,
      );
      scoped = scoped.filter(
        (u) => u.kind !== 'module' || u.parentFilterKey === options.componentKey,
      );
      scoped = scoped.filter((u) => u.kind !== 'lib');
      // @intent A project-wide unit is never meaningfully "scoped into" one component — same
      // exclusion already applied to 'lib' units above (Phase 6)
      scoped = scoped.filter((u) => u.kind !== 'project');
    }
    if (options.moduleKey) {
      scoped = scoped.filter((u) => u.kind !== 'module' || u.filterKey === options.moduleKey);
    }
    return scoped;
  }

  // @intent AC-4.2 — a component-scope journey whose owned_paths all resolve inside one sibling
  // module's owned_paths should be flagged for demotion, not silently allowed
  private checkPlacement(journeys: JourneyRecord[], units: JourneyUnit[]): JourneyFinding[] {
    const findings: JourneyFinding[] = [];
    const modulesByParent = units.filter((u) => u.kind === 'module');

    for (const { journey, unit } of journeys) {
      if (journey.scope !== 'component') continue;
      const siblingModules = modulesByParent.filter((m) => m.path.startsWith(unit.path + path.sep));
      for (const module of siblingModules) {
        const relativeToModule = path.relative(unit.path, module.path);
        const allContained = journey.owned_paths.every((glob) =>
          this.globIsContainedUnder(glob, relativeToModule),
        );
        if (allContained) {
          findings.push({
            category: 'placement',
            journeyId: journey.id,
            message:
              `[${unit.key}] Journey "${journey.id}" is declared at scope "component" but all ` +
              `its owned_paths resolve inside module "${module.key}" (${relativeToModule}) — ` +
              `flagged for demotion to scope "module" at that level (AC-4.2).`,
            file: path.join(unit.path, 'thonnas-journeys.json'),
          });
        }
      }
    }
    return findings;
  }

  private globIsContainedUnder(glob: string, moduleRelativePath: string): boolean {
    const normalizedGlob = glob.replace(/\\/g, '/');
    const normalizedModule = moduleRelativePath.replace(/\\/g, '/');
    return normalizedGlob === normalizedModule || normalizedGlob.startsWith(`${normalizedModule}/`);
  }

  // @intent Lightweight regex scan for `@usecase` annotations — full AST containment is Phase 2's
  // (journeys impact) concern; this phase only needs "does this name exist anywhere in source".
  // `@usecase` is used far more broadly than journeys alone (every architecture-level UseCase,
  // whether or not it's part of a journey), so this map is a general name->files index, not a
  // journey-scoped one — callers decide which names they care about.
  private async collectUseCaseAnnotations(units: JourneyUnit[]): Promise<Map<string, string[]>> {
    const nameToFiles = new Map<string, string[]>();
    for (const unit of units) {
      const files = await listUnitSourceFiles(unit.path);
      for (const file of files) {
        let content: string;
        try {
          content = await fs.readFile(file, 'utf8');
        } catch {
          continue;
        }
        let match: RegExpExecArray | null;
        USECASE_ANNOTATION_RE.lastIndex = 0;
        while ((match = USECASE_ANNOTATION_RE.exec(content)) !== null) {
          const name = match[1];
          const existing = nameToFiles.get(name) ?? [];
          existing.push(file);
          nameToFiles.set(name, existing);
        }
      }
    }
    return nameToFiles;
  }

  // @intent Recursively list source files under a unit, skipping node_modules/dist/hidden/test dirs

  // @intent AC-5.2/AC-5.3 — status:active journeys with a use_case_id that has zero matching
  // `@usecase` code references anywhere in the unit are reported, one finding per missing
  // use_case_id (not just a binary dead/alive per journey) so partial coverage gaps are visible
  // too. There is deliberately no "orphan annotation" check here: `@usecase` is architecture-
  // thonnas's general UseCase-traceability tag, used far more broadly than journeys alone (e.g.
  // tm-ecommerce alone has dozens of `@usecase` tags unrelated to any journey — Entitlement,
  // Hooks, IAP, etc.), so flagging every `@usecase` that isn't referenced by a journey would be
  // overwhelmingly noisy and isn't a real violation of anything. e2e coverage detection is out
  // of this phase's scope, so "no e2e signal" is treated as "cannot verify," not folded into
  // this check as a second positive signal.
  private checkDeadJourneys(
    journeys: JourneyRecord[],
    annotationNames: Map<string, string[]>,
  ): JourneyFinding[] {
    const findings: JourneyFinding[] = [];
    for (const { journey, unit } of journeys) {
      if (journey.status !== 'active') continue;
      // @intent FEAT-015 — a name declared by one of the journey's steps is reported as `dead-step` (checkDeadSteps) instead
      const stepDeclared = new Set((journey.steps ?? []).flatMap((s) => s.use_case_ids ?? []));
      for (const useCaseId of journey.use_case_ids) {
        const references = annotationNames.get(useCaseId) ?? [];
        if (references.length === 0 && !stepDeclared.has(useCaseId)) {
          findings.push({
            category: 'dead-journey',
            journeyId: journey.id,
            message:
              `[${unit.key}] Journey "${journey.id}" declares use_case_id "${useCaseId}" but ` +
              `has zero @usecase code references for it.`,
            file: path.join(unit.path, 'thonnas-journeys.json'),
          });
        }
      }
    }
    return findings;
  }

  // @intent AC-14.3 — a status:active journey with no e2e spec at its scope-appropriate
  // convention path (resolveE2ESpecPath) is a distinct failure mode from checkDeadJourneys:
  // code-annotation coverage and e2e-test coverage are orthogonal signals, so this is its own
  // category ('missing-e2e'), not folded into 'dead-journey'. Always names the exact resolved
  // path it looked for (never just "missing") — a journey e2e spec that exists but is
  // misnamed/mislocated is otherwise indistinguishable from one that was never written.
  private async checkMissingE2ECoverage(journeys: JourneyRecord[]): Promise<JourneyFinding[]> {
    const findings: JourneyFinding[] = [];
    for (const { journey, unit } of journeys) {
      if (journey.status !== 'active') continue;
      const specPath = resolveE2ESpecPath(unit, journey.id);
      if (!(await fs.pathExists(specPath))) {
        findings.push({
          category: 'missing-e2e',
          journeyId: journey.id,
          message:
            `[${unit.key}] Journey "${journey.id}" is status:active but has no e2e spec at ` +
            `${specPath}.`,
          file: specPath,
        });
      }
    }
    return findings;
  }
}

