import { checkStepUseCases, checkDeadSteps, checkDomains, JourneyRecord, JourneyUnit, JourneyValidator } from '../journey-validator';
import type { UnitMeta } from '../use-case-link-index';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

const unit: JourneyUnit = { kind: 'component', key: 'comp', path: '/p/comp', filterKey: 'comp' };
const projectUnit: JourneyUnit = { kind: 'project', key: 'proj', path: '/p', filterKey: 'proj' };

function rec(
  over: { status?: 'active' | 'draft' | 'deprecated'; ids?: string[]; steps?: Array<{ id: string; use_case_ids?: string[] }> },
): JourneyRecord {
  return {
    unit,
    journey: {
      id: 'j',
      actor: { type: 'person' },
      scope: 'component',
      steps: (over.steps ?? [{ id: 's1' }]).map((s) => ({ description: 'd', ...s })),
      use_case_ids: over.ids ?? ['A', 'B'],
      owned_paths: ['src/**'],
      status: over.status ?? 'active',
    },
  };
}

describe('checkStepUseCases (AC-1.3, AC-1.5)', () => {
  it('is silent for journeys without step use_case_ids', () => {
    expect(checkStepUseCases([rec({})])).toEqual([]);
  });

  it('flags a step id missing from the journey ids, naming journey/step/id', () => {
    const findings = checkStepUseCases([rec({ steps: [{ id: 's1', use_case_ids: ['A', 'Z'] }, { id: 's2', use_case_ids: ['B'] }] })]);
    const errors = findings.filter((f) => f.severity !== 'warning');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ category: 'step-use-case-not-in-journey', journeyId: 'j', stepId: 's1' });
    expect(errors[0].message).toContain('"Z"');
  });

  it('flags duplicate ids within one step; an empty list is valid', () => {
    const dup = checkStepUseCases([rec({ steps: [{ id: 's1', use_case_ids: ['A', 'A'] }] })]);
    expect(dup.some((f) => f.category === 'duplicate-step-use-case')).toBe(true);
    expect(checkStepUseCases([rec({ steps: [{ id: 's1', use_case_ids: [] }] })])).toEqual([]);
  });

  it('warns (not errors) when every step has ids but a journey id is unused by steps', () => {
    const findings = checkStepUseCases([rec({ steps: [{ id: 's1', use_case_ids: ['A'] }] })]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ category: 'journey-use-case-unused-by-steps', severity: 'warning' });
  });

  it('does not warn when some step has no ids', () => {
    const findings = checkStepUseCases([rec({ steps: [{ id: 's1', use_case_ids: ['A'] }, { id: 's2' }] })]);
    expect(findings).toEqual([]);
  });
});

describe('checkDeadSteps (AC-1.4)', () => {
  const annotated = new Map<string, string[]>([['A', ['f.ts']]]);

  it('flags an active journey step id with no @usecase reference', () => {
    const findings = checkDeadSteps([rec({ steps: [{ id: 's1', use_case_ids: ['A'] }, { id: 's2', use_case_ids: ['B'] }] })], annotated);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ category: 'dead-step', journeyId: 'j', stepId: 's2' });
  });

  it('skips draft and deprecated journeys', () => {
    for (const status of ['draft', 'deprecated'] as const) {
      expect(checkDeadSteps([rec({ status, steps: [{ id: 's1', use_case_ids: ['B'] }] })], annotated)).toEqual([]);
    }
  });

  it('does not double-report an id missing from the journey ids (only the subset finding applies)', () => {
    const r = rec({ ids: ['A'], steps: [{ id: 's1', use_case_ids: ['Z'] }] });
    expect(checkDeadSteps([r], annotated)).toEqual([]);
    expect(checkStepUseCases([r]).map((f) => f.category)).toContain('step-use-case-not-in-journey');
  });
});

describe('checkDomains (AC-5.2)', () => {
  it('reports a use case declared with two domains as an error', () => {
    const metas: UnitMeta[] = [
      { unit, useCases: { Cart: { domain: 'ecommerce' } } },
      { unit: { ...unit, key: 'other', path: '/p/other' }, useCases: { Cart: { domain: 'billing' } } },
    ];
    const findings = checkDomains(metas, undefined);
    expect(findings).toHaveLength(1);
    expect(findings[0].category).toBe('use-case-domain-conflict');
    expect(findings[0].severity).toBeUndefined();
  });

  it('allows domains only in the project-scope file', () => {
    const findings = checkDomains([{ unit, useCases: {}, domains: ['ecommerce'] }, { unit: projectUnit, useCases: {}, domains: ['ecommerce'] }], undefined);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ category: 'domains-outside-project-scope' });
  });

  it('warns on an unknown domain only when an allow-list exists', () => {
    const metas: UnitMeta[] = [{ unit, useCases: { Cart: { domain: 'ecommerce' }, Odd: { domain: 'weird' } } }];
    expect(checkDomains(metas, undefined)).toEqual([]);
    const findings = checkDomains(metas, ['ecommerce']);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ category: 'unknown-domain', severity: 'warning' });
  });
});

describe('JourneyValidator.validate with step use cases (end to end)', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-steps-'));
    const dir = path.join(root, 'components', 'demo');
    await fs.mkdirp(path.join(dir, 'src'));
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), { name: '@thonnas/demo', version: '1.0.0', thonnas: { package_type: 'component' } });
    await fs.writeFile(path.join(dir, 'src', 'a.ts'), '/** @usecase Alpha@1.0.0 */\nexport function a() { return 1; }\n');
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  async function writeJourneys(file: unknown): Promise<void> {
    await fs.writeJson(path.join(root, 'components', 'demo', 'thonnas-journeys.json'), file);
  }

  const base = (extra: Record<string, unknown>, steps: unknown) => ({
    journeys: [{ id: 'j', actor: { type: 'person' }, scope: 'component', steps, use_case_ids: ['Alpha', 'Beta'], owned_paths: ['src/**'], status: 'active' }],
    ...extra,
  });

  it('reports dead-step (not dead-journey) for a step-declared name with no annotation', async () => {
    await writeJourneys(base({}, [{ id: 's1', description: 'd', use_case_ids: ['Alpha'] }, { id: 's2', description: 'd', use_case_ids: ['Beta'] }]));
    const result = await new JourneyValidator(root).validate();
    const categories = result.findings.map((f) => f.category);
    expect(categories).toContain('dead-step');
    expect(categories).not.toContain('dead-journey');
    expect(result.valid).toBe(false);
  });

  it('keeps dead-journey for a journey-level name no step declares', async () => {
    await writeJourneys(base({}, [{ id: 's1', description: 'd', use_case_ids: ['Alpha'] }, { id: 's2', description: 'd' }]));
    const categories = (await new JourneyValidator(root).validate()).findings.map((f) => f.category);
    expect(categories).toContain('dead-journey');
    expect(categories).not.toContain('dead-step');
  });

  it('a warning-only run is valid', async () => {
    // draft journey with only an annotated name: no errors, only potential warnings
    await writeJourneys({
      journeys: [{ id: 'j', actor: { type: 'person' }, scope: 'component', steps: [{ id: 's1', description: 'd', use_case_ids: ['Alpha'] }], use_case_ids: ['Alpha'], owned_paths: ['src/**'], status: 'draft' }],
      use_cases: { Alpha: { domain: 'ecommerce' } },
    });
    const result = await new JourneyValidator(root).validate();
    expect(result.findings.filter((f) => f.severity !== 'warning')).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('listUnitMeta returns use_cases per unit', async () => {
    await writeJourneys({
      journeys: [{ id: 'j', actor: { type: 'person' }, scope: 'component', steps: [{ id: 's1', description: 'd' }], use_case_ids: ['Alpha'], owned_paths: ['src/**'], status: 'draft' }],
      use_cases: { Alpha: { domain: 'ecommerce' } },
    });
    const metas = await new JourneyValidator(root).listUnitMeta();
    expect(metas).toHaveLength(1);
    expect(metas[0].useCases).toEqual({ Alpha: { domain: 'ecommerce' } });
  });
});

