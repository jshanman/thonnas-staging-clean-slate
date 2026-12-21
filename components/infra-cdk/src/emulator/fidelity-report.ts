// @intent Turn a matrix run into the per-stack fidelity report (US-9): pass, fail (a regression) or expected-fail (a known gap).
import { listFamilies, type FamilySpec } from './families';
import { gapsForFamily, type KnownGap } from './known-gaps';
import type { DeployFailure } from './failure-parser';
import type { FamilyResult, MatrixReport } from './matrix-report';

export type StackStatus = 'pass' | 'fail' | 'expected-fail';
export type FamilyStatus = StackStatus | 'regression' | 'not-attempted';

export interface StackResult {
  name: string;
  family: string;
  status: StackStatus;
  expectedFailReason?: string;
  failingResource?: string;
  message?: string;
  upstreamIssue?: string;
}

export interface FamilySummary {
  name: string;
  status: FamilyStatus;
  /** Stack ids the family deploys, in deploy order. */
  stacks: string[];
  /** CloudFormation resource types present after the deploy: what was actually created (L-9). */
  resourceTypes: string[];
  note?: string;
}

export interface FidelityReport {
  emulatorVersion: string;
  generatedAt: string;
  cdkVersion?: string;
  endpoint?: string;
  stacks: StackResult[];
  families: FamilySummary[];
  /** Known gaps that no family exercises, listed so the report names every limitation. */
  gapsNotExercised: KnownGap[];
  /** One line per regression; the validate command exits non-zero when this is not empty. */
  regressions: string[];
}

const failureOf = (result: FamilyResult): Partial<DeployFailure> & { message: string } =>
  (result.failure ?? { message: 'failed with no message' }) as Partial<DeployFailure> & { message: string };

const resourceLabel = (failure: Partial<DeployFailure>): string | undefined => {
  const label = [failure.resourceType, failure.logicalId].filter(Boolean).join(' / ');
  return label || undefined;
};

/** @intent Stacks before the failing one deployed; the failing one and any after it did not */
function stackResultsForFailure(family: FamilySpec, result: FamilyResult, status: 'fail' | 'expected-fail', gap?: KnownGap): StackResult[] {
  const failure = failureOf(result);
  const failingIndex = failure.stack ? family.stackIds.indexOf(failure.stack) : -1;
  return family.stackIds.map((stackName, index) => {
    if (failingIndex >= 0 && index < failingIndex) return { name: stackName, family: family.name, status: 'pass' as const };
    const isFailing = failingIndex < 0 || index === failingIndex;
    return {
      name: stackName,
      family: family.name,
      status,
      ...(gap ? { expectedFailReason: gap.reason } : {}),
      ...(isFailing
        ? { failingResource: resourceLabel(failure), message: failure.message }
        : { message: `not deployed because ${failure.stack} failed` }),
      ...(gap?.upstreamIssue ? { upstreamIssue: gap.upstreamIssue } : {}),
    };
  });
}

/**
 * Does the failure name the resource type of one of the family's known gaps? A different failure on a listed family is still a regression,
 * and so is a failure whose resource could not be read from the output (for example a rollback left by an earlier run): it cannot be
 * confirmed as the known gap, so it must not hide a new problem.
 */
const matchingGap = (gaps: KnownGap[], failure: Partial<DeployFailure>): KnownGap | undefined =>
  failure.resourceType ? gaps.find((gap) => gap.resourceType === failure.resourceType) : undefined;

export interface ClassifyInput {
  matrix: MatrixReport;
  gaps: KnownGap[];
  emulatorVersion: string;
  families?: FamilySpec[];
}

export function classify(input: ClassifyInput): FidelityReport {
  const specs = new Map((input.families ?? listFamilies()).map((f) => [f.name as string, f]));
  const stacks: StackResult[] = [];
  const families: FamilySummary[] = [];
  const regressions: string[] = [];

  for (const result of input.matrix.families) {
    const spec = specs.get(result.name);
    if (!spec) throw new Error(`The matrix reported an unknown family "${result.name}".`);
    const familyGaps = gapsForFamily(input.gaps, result.name);
    const summary: FamilySummary = {
      name: result.name,
      status: 'pass',
      stacks: spec.stackIds.slice(),
      resourceTypes: result.resourceTypes ?? [],
      ...(result.note ? { note: result.note } : {}),
    };

    if (result.status === 'not-attempted') {
      summary.status = 'not-attempted';
    } else if (result.status === 'pass') {
      for (const stackName of spec.stackIds) stacks.push({ name: stackName, family: result.name, status: 'pass' });
      if (familyGaps.length > 0) {
        summary.status = 'regression';
        regressions.push(`${result.name}: listed as an expected failure but now passes; remove the known gap (${familyGaps.map((g) => g.resourceType).join(', ')}) and commit the new report`);
      }
    } else {
      const failure = failureOf(result);
      const gap = matchingGap(familyGaps, failure);
      if (gap) {
        summary.status = 'expected-fail';
        stacks.push(...stackResultsForFailure(spec, result, 'expected-fail', gap));
      } else {
        summary.status = 'fail';
        stacks.push(...stackResultsForFailure(spec, result, 'fail'));
        const known = familyGaps.length > 0 ? ` (the known gap is ${familyGaps.map((g) => g.resourceType).join(', ')})` : '';
        const unread = !failure.resourceType && familyGaps.length > 0 ? ' (the failing resource could not be read, so it cannot be confirmed as the known gap; restart the emulator for a clean run)' : '';
        regressions.push(`${result.name}: failed${failure.resourceType ? ` on ${failure.resourceType}` : ''}${known}${unread}: ${failure.message}`);
      }
    }
    families.push(summary);
  }

  return {
    emulatorVersion: input.emulatorVersion,
    generatedAt: input.matrix.generatedAt,
    ...(input.matrix.cdkVersion ? { cdkVersion: input.matrix.cdkVersion } : {}),
    endpoint: input.matrix.endpoint,
    stacks,
    families,
    gapsNotExercised: input.gaps.filter((gap) => gap.family === undefined),
    regressions,
  };
}

/** Exit code of the validate command: non-zero only for regressions, never for expected failures. */
export const exitCodeForReport = (report: FidelityReport): number => (report.regressions.length > 0 ? 1 : 0);

