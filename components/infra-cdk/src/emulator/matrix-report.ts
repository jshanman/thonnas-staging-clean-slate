// @intent Pure helpers for the emulator deploy matrix: flags, selection, no-op detection, result table
import { listFamilies, type FamilyName, type FamilySpec } from './families';
import type { DeployFailure } from './failure-parser';

export type FamilyStatus = 'pass' | 'fail' | 'not-attempted';
export type DeployOutcome = 'success' | 'failed' | 'skipped';
export type SecondDeployOutcome = 'no-changes' | 'changed' | 'skipped';

export interface FamilyResult {
  name: FamilyName;
  status: FamilyStatus;
  firstDeploy: DeployOutcome;
  secondDeploy: SecondDeployOutcome;
  failure: DeployFailure | { message: string } | null;
  /** null when the family creates no secrets; otherwise whether the expected secrets exist after deploy. */
  secretsConfirmed: boolean | null;
  /** Required resource types absent from the deployed stacks (empty when none). */
  missingResources?: string[];
  /** CloudFormation resource types present in the family's deployed stacks (what was actually created, L-9). */
  resourceTypes?: string[];
  note?: string;
}

export interface MatrixReport {
  generatedAt: string;
  endpoint: string;
  /** Installed emulator version (INFRA_AWS_EMULATOR_VERSION); only present when the emulator published it. */
  emulatorVersion?: string;
  cdkVersion?: string;
  families: FamilyResult[];
}

export interface MatrixArgs {
  only?: string[];
  includeRds: boolean;
  includeKnownGaps: boolean;
}

// @intent Parse --only <a,b> and --include-rds; reject anything else so typos cannot silently skip families
export function parseMatrixArgs(argv: string[]): MatrixArgs {
  const args: MatrixArgs = { includeRds: false, includeKnownGaps: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--include-rds') {
      args.includeRds = true;
    } else if (arg === '--include-known-gaps') {
      args.includeKnownGaps = true;
    } else if (arg === '--only') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--only needs a comma-separated list of family names.');
      args.only = value.split(',').map((s) => s.trim()).filter(Boolean);
      i++;
    } else if (arg.startsWith('--only=')) {
      args.only = arg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      throw new Error(`Unknown option "${arg}". Supported: --only <names>, --include-rds, --include-known-gaps.`);
    }
  }
  return args;
}

/** Split the requested families into those to deploy and those listed as not attempted. */
export function selectFamilies(
  args: MatrixArgs,
  all: FamilySpec[] = listFamilies(),
): { run: FamilySpec[]; notAttempted: FamilySpec[] } {
  let candidates = all;
  if (args.only) {
    const known = new Set(all.map((f) => f.name as string));
    const unknown = args.only.filter((name) => !known.has(name));
    if (unknown.length > 0) {
      throw new Error(`Unknown family: ${unknown.join(', ')}. Known families: ${all.map((f) => f.name).join(', ')}.`);
    }
    candidates = all.filter((f) => args.only!.includes(f.name));
  }
  const run: FamilySpec[] = [];
  const notAttempted: FamilySpec[] = [];
  for (const family of candidates) {
    const optedIn =
      family.attemptedByDefault ||
      (family.optInFlag === '--include-known-gaps' && args.includeKnownGaps) ||
      (family.optInFlag === '--include-rds' && args.includeRds);
    if (optedIn) run.push(family);
    else notAttempted.push(family);
  }
  return { run, notAttempted };
}

/** A repeat deploy is a no-op when every stack of the family printed "(no changes)". */
export function isNoChangeDeploy(output: string, stackIds: string[]): boolean {
  return stackIds.every((id) => new RegExp(`${id}\\s*\\(no changes\\)`).test(output));
}

export function notAttemptedResult(family: FamilySpec): FamilyResult {
  return {
    name: family.name,
    status: 'not-attempted',
    firstDeploy: 'skipped',
    secondDeploy: 'skipped',
    failure: null,
    secretsConfirmed: null,
    note: `not attempted (${family.notAttemptedReason ?? 'excluded by default'})`,
  };
}

const failureText = (result: FamilyResult): string => {
  if (!result.failure) return '';
  const f = result.failure as Partial<DeployFailure> & { message: string };
  const where = [f.stack, f.resourceType, f.logicalId].filter(Boolean).join(' / ');
  return where ? `${where}: ${f.message}` : f.message;
};

// @intent Render the result table shown after a matrix run
export function formatMatrixTable(report: MatrixReport): string {
  const rows = report.families.map((r) => ({
    family: r.name,
    status: r.status === 'not-attempted' ? (r.note?.includes('US-6') ? 'not attempted (US-6)' : 'not attempted (known gap)') : r.status,
    first: r.firstDeploy,
    second: r.secondDeploy,
    detail:
      r.status === 'fail'
        ? failureText(r)
        : [r.note, r.secretsConfirmed === true ? 'secrets confirmed' : ''].filter(Boolean).join('; '),
  }));
  const header = { family: 'family', status: 'status', first: 'first deploy', second: 'second deploy', detail: 'detail' };
  const widths = (Object.keys(header) as Array<keyof typeof header>).map((key) =>
    Math.max(header[key].length, ...rows.map((r) => String(r[key]).length)),
  );
  const line = (r: typeof header) =>
    (Object.keys(header) as Array<keyof typeof header>)
      .map((key, i) => String(r[key]).padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  return [line(header), ...rows.map(line)].join('\n');
}

/** Process exit code: 0 when every attempted family passed (not-attempted families do not fail the run). */
export function exitCodeFor(report: MatrixReport): number {
  return report.families.some((r) => r.status === 'fail') ? 1 : 0;
}

