/**
 * UseCaseLinkIndex — one reverse index from a bare UseCase Name to every journey, step and
 * domain declaration that mentions it (FEAT-015 design amendment A7). Built once per run and
 * shared by the validator, `journeys impact` and (later) `journeys coverage`, instead of each
 * keeping its own name -> journeys map.
 *
 * @usecase JourneyStepLinkage@1.0.0
 * @usecase JourneyDomain@1.0.0
 */

import * as path from 'path';
import type { JourneyRecord, JourneyUnit } from './journey-validator';
import type { UseCaseDeclaration } from './journey-schema';

/** File-level metadata of one unit's thonnas-journeys.json (independent of whether its journeys are valid/in scope). */
export interface UnitMeta {
  unit: JourneyUnit;
  useCases: Record<string, UseCaseDeclaration>;
  /** The unit's `domains` allow-list, when declared. */
  domains?: string[];
}

export interface StepLink {
  journeyId: string;
  stepId: string;
}

export interface DomainDeclaration {
  domain: string;
  unitKey: string;
  file: string;
}

export interface DomainConflict {
  name: string;
  declarations: DomainDeclaration[];
}

// @intent Build name -> journeys/steps/domains once so every consumer resolves links identically and in a stable order
export class UseCaseLinkIndex {
  private readonly journeysByName = new Map<string, JourneyRecord[]>();
  private readonly stepsByName = new Map<string, StepLink[]>();
  private readonly domainsByName = new Map<string, DomainDeclaration[]>();

  constructor(records: JourneyRecord[], metas: UnitMeta[] = []) {
    for (const record of records) {
      for (const name of record.journey.use_case_ids) {
        this.push(this.journeysByName, name, record, (r) => r.journey.id === record.journey.id && r.unit.path === record.unit.path);
      }
      for (const step of record.journey.steps ?? []) {
        for (const name of step.use_case_ids ?? []) {
          this.push(this.stepsByName, name, { journeyId: record.journey.id, stepId: step.id }, (s) => s.journeyId === record.journey.id && s.stepId === step.id);
        }
      }
    }
    for (const meta of metas) {
      const file = path.join(meta.unit.path, 'thonnas-journeys.json');
      for (const name of Object.keys(meta.useCases).sort()) {
        const list = this.domainsByName.get(name) ?? [];
        list.push({ domain: meta.useCases[name].domain, unitKey: meta.unit.key, file });
        this.domainsByName.set(name, list);
      }
    }
  }

  private push<T>(map: Map<string, T[]>, name: string, value: T, same: (existing: T) => boolean): void {
    const list = map.get(name) ?? [];
    if (!list.some(same)) list.push(value);
    map.set(name, list);
  }

  /** Every journey (any status) whose journey-level `use_case_ids` contains the name. */
  journeysFor(name: string): JourneyRecord[] {
    return this.journeysByName.get(name) ?? [];
  }

  /** Every step (any journey status) whose `use_case_ids` contains the name. */
  stepsFor(name: string): StepLink[] {
    return this.stepsByName.get(name) ?? [];
  }

  /** The declared domain of a name (first declaration wins when conflicting; see `domainConflicts`). */
  domainOf(name: string): string | undefined {
    return this.domainsByName.get(name)?.[0]?.domain;
  }

  /** Names declared with more than one distinct domain, sorted by name. */
  domainConflicts(): DomainConflict[] {
    const conflicts: DomainConflict[] = [];
    for (const name of [...this.domainsByName.keys()].sort()) {
      const declarations = this.domainsByName.get(name) ?? [];
      if (new Set(declarations.map((d) => d.domain)).size > 1) conflicts.push({ name, declarations });
    }
    return conflicts;
  }
}

