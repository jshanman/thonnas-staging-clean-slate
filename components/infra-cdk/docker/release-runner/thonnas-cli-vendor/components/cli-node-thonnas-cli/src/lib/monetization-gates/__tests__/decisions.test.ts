/**
 * @usecase MonetizationFeatureGate@1.0.0
 * @intent FEAT-005 T-8.2: only the documented shape of the decisions payload is kept (AC-9.1, AC-9.3, AC-9.6)
 */
import { BUILT_IN_GATES, DEFAULT_REFRESH_SECONDS, isStale, parseDecisions, parseStoredDecisions, toStoredDecisions } from '../decisions';

const payload = (over: Record<string, unknown> = {}) => ({
  decidedAt: '2026-11-17T10:00:00.000Z',
  refreshAfterSeconds: 300,
  source: 'provider',
  features: {
    revenue_share: { enabled: true },
    pay_on_install: { enabled: false },
    subscribe_on_install: { enabled: true },
    pay_on_deploy: { enabled: false },
    subscribe_on_deploy: { enabled: false },
  },
  ...over,
});

describe('parseDecisions', () => {
  it('reads the exact payload the marketplace sends', () => {
    expect(parseDecisions(payload())).toEqual({
      decidedAt: '2026-11-17T10:00:00.000Z',
      refreshAfterSeconds: 300,
      source: 'provider',
      features: { revenue_share: true, pay_on_install: false, subscribe_on_install: true, pay_on_deploy: false, subscribe_on_deploy: false },
    });
  });

  it('drops extra fields, unknown features, params and ids', () => {
    const parsed = parseDecisions(payload({ plan_sku: 'starter', userId: 'u1', email: 'a@b.c', features: { ...payload().features, mystery: { enabled: true, value: 3 } } }));
    expect(JSON.stringify(parsed)).not.toMatch(/plan_sku|userId|email|mystery/);
  });

  it('a missing or mistyped feature means its built-in default', () => {
    const parsed = parseDecisions(payload({ features: { revenue_share: { enabled: 'yes' }, pay_on_install: { enabled: true } } }));
    expect(parsed?.features).toEqual({ ...BUILT_IN_GATES, pay_on_install: true });
  });

  it('a wrong shape is null', () => {
    for (const bad of [null, undefined, 'x', 5, [], {}, payload({ decidedAt: 'not a date' }), payload({ decidedAt: 7 }), payload({ features: null }), payload({ features: 'on' })]) {
      expect(parseDecisions(bad)).toBeNull();
    }
  });

  it('the window defaults to 300 s and stays between 60 and 3600', () => {
    expect(parseDecisions(payload({ refreshAfterSeconds: undefined }))?.refreshAfterSeconds).toBe(DEFAULT_REFRESH_SECONDS);
    expect(parseDecisions(payload({ refreshAfterSeconds: 'soon' }))?.refreshAfterSeconds).toBe(DEFAULT_REFRESH_SECONDS);
    expect(parseDecisions(payload({ refreshAfterSeconds: 5 }))?.refreshAfterSeconds).toBe(60);
    expect(parseDecisions(payload({ refreshAfterSeconds: 99999 }))?.refreshAfterSeconds).toBe(3600);
    expect(parseDecisions(payload({ refreshAfterSeconds: 120 }))?.refreshAfterSeconds).toBe(120);
  });

  it('an unknown source is "defaults"', () => {
    expect(parseDecisions(payload({ source: 'moon' }))?.source).toBe('defaults');
  });
});

describe('built-in defaults (AC-9.3)', () => {
  it('revenue share on, the four paid paths off', () => {
    expect(BUILT_IN_GATES).toEqual({ revenue_share: true, pay_on_install: false, subscribe_on_install: false, pay_on_deploy: false, subscribe_on_deploy: false });
  });
});

describe('isStale', () => {
  const d = parseDecisions(payload())!;
  const at = Date.parse(d.decidedAt);
  it('fresh inside the window, stale after it', () => {
    expect(isStale(d, at + 299_000)).toBe(false);
    expect(isStale(d, at + 301_000)).toBe(true);
  });
  it('a decision dated far in the future is stale', () => {
    expect(isStale(d, at - 301_000)).toBe(true);
    expect(isStale(d, at - 10_000)).toBe(false);
  });
});

describe('the window runs from the local read time', () => {
  const base = parseDecisions(payload())!;
  const readAt = Date.parse('2026-11-17T10:30:00.000Z');
  it('a server clock far from the local one does not make a fresh copy stale', () => {
    // decidedAt (server) is 30 minutes before the local read: measured from decidedAt it would be stale at once
    const d = { ...base, storedAt: new Date(readAt).toISOString() };
    expect(isStale(d, readAt + 60_000)).toBe(false);
    expect(isStale(d, readAt + 301_000)).toBe(true);
    // and a server clock ahead of the local one
    const ahead = { ...base, decidedAt: new Date(readAt + 3_600_000).toISOString(), storedAt: new Date(readAt).toISOString() };
    expect(isStale(ahead, readAt + 60_000)).toBe(false);
  });
  it('a file without storedAt (older) falls back to decidedAt', () => {
    expect(isStale(base, Date.parse(base.decidedAt) + 301_000)).toBe(true);
    expect(isStale(base, Date.parse(base.decidedAt) + 60_000)).toBe(false);
  });
  it('a read time far in the future (an edited file) is stale', () => {
    expect(isStale({ ...base, storedAt: new Date(readAt + 3_600_000).toISOString() }, readAt)).toBe(true);
  });
  it('the stored section keeps a valid storedAt and drops a bad one', () => {
    const stored = toStoredDecisions(base, '2026-11-17T10:30:00.000Z');
    expect(parseStoredDecisions(stored)?.storedAt).toBe('2026-11-17T10:30:00.000Z');
    expect(parseStoredDecisions({ ...stored, storedAt: 'soon' })?.storedAt).toBeUndefined();
  });
});

describe('stored section', () => {
  it('round trips and keeps only the five booleans, the time, the window and the source', () => {
    const d = parseDecisions(payload())!;
    const stored = toStoredDecisions({ ...d, extra: 'x' } as never);
    expect(Object.keys(stored).sort()).toEqual(['decidedAt', 'features', 'refreshAfterSeconds', 'source', 'storedAt']);
    expect(parseStoredDecisions(JSON.parse(JSON.stringify(stored)))).toEqual({ ...d, storedAt: stored.storedAt });
  });
  it('anything that is not that shape is nothing stored', () => {
    for (const bad of [null, 'x', {}, { decidedAt: 'x' }, { decidedAt: '2026-11-17T10:00:00Z', refreshAfterSeconds: 300, source: 'provider', features: { revenue_share: true } }]) {
      expect(parseStoredDecisions(bad)).toBeNull();
    }
  });
});

