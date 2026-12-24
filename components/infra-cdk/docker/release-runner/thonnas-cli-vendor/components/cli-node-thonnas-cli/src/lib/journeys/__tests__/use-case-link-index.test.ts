import { UseCaseLinkIndex, UnitMeta } from '../use-case-link-index';
import type { JourneyRecord, JourneyUnit } from '../journey-validator';

const unitA: JourneyUnit = { kind: 'component', key: 'comp-a', path: '/p/a', filterKey: 'a' };
const unitB: JourneyUnit = { kind: 'component', key: 'comp-b', path: '/p/b', filterKey: 'b' };

function record(unit: JourneyUnit, id: string, ids: string[], steps: Array<{ id: string; use_case_ids?: string[] }> = []): JourneyRecord {
  return {
    unit,
    journey: {
      id,
      actor: { type: 'person' },
      scope: 'component',
      steps: steps.map((s) => ({ description: 'd', ...s })),
      use_case_ids: ids,
      owned_paths: ['src/**'],
      status: 'active',
    },
  };
}

describe('UseCaseLinkIndex', () => {
  it('fans a name out across journeys and steps in deterministic order', () => {
    const index = new UseCaseLinkIndex([
      record(unitA, 'j1', ['Cart', 'Pay'], [{ id: 's1', use_case_ids: ['Cart'] }, { id: 's2', use_case_ids: ['Pay', 'Cart'] }]),
      record(unitB, 'j2', ['Cart']),
    ]);
    expect(index.journeysFor('Cart').map((r) => r.journey.id)).toEqual(['j1', 'j2']);
    expect(index.stepsFor('Cart')).toEqual([
      { journeyId: 'j1', stepId: 's1' },
      { journeyId: 'j1', stepId: 's2' },
    ]);
    expect(index.stepsFor('Missing')).toEqual([]);
    expect(index.journeysFor('Missing')).toEqual([]);
  });

  it('does not duplicate when the same journey is passed twice', () => {
    const r = record(unitA, 'j1', ['Cart'], [{ id: 's1', use_case_ids: ['Cart'] }]);
    const index = new UseCaseLinkIndex([r, r]);
    expect(index.journeysFor('Cart')).toHaveLength(1);
    expect(index.stepsFor('Cart')).toHaveLength(1);
  });

  it('resolves domains and reports conflicts across two files', () => {
    const metas: UnitMeta[] = [
      { unit: unitA, useCases: { Cart: { domain: 'ecommerce' }, Login: { domain: 'user-management' } } },
      { unit: unitB, useCases: { Cart: { domain: 'billing' } } },
    ];
    const index = new UseCaseLinkIndex([], metas);
    expect(index.domainOf('Login')).toBe('user-management');
    expect(index.domainOf('Cart')).toBe('ecommerce');
    expect(index.domainOf('Nope')).toBeUndefined();
    const conflicts = index.domainConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].name).toBe('Cart');
    expect(conflicts[0].declarations.map((d) => d.domain)).toEqual(['ecommerce', 'billing']);
  });

  it('agreeing declarations in two files are not a conflict; no metas means no domains', () => {
    const agree = new UseCaseLinkIndex([], [
      { unit: unitA, useCases: { Cart: { domain: 'ecommerce' } } },
      { unit: unitB, useCases: { Cart: { domain: 'ecommerce' } } },
    ]);
    expect(agree.domainConflicts()).toEqual([]);
    expect(new UseCaseLinkIndex([]).domainOf('Cart')).toBeUndefined();
  });
});

