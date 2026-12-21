import {
  RuntimeConformanceError,
  assertConformsToRuntime,
  isConformingRuntime,
} from '../runtime-conformance';

function fullRuntime() {
  return {
    defaultModel: 'm',
    isAvailable: async () => true,
    merge: async () => ({ ok: true as const, mergedContent: '' }),
    prompt: async () => ({ text: '' }),
  };
}

describe('assertConformsToRuntime', () => {
  it('accepts a fully conforming runtime', () => {
    expect(() => assertConformsToRuntime(fullRuntime())).not.toThrow();
  });

  it('accepts a merge-only runtime (no prompt)', () => {
    const r = fullRuntime() as Record<string, unknown>;
    delete r.prompt;
    expect(() => assertConformsToRuntime(r)).not.toThrow();
  });

  it.each([null, undefined, 42, 'x'])('rejects non-object %p', (value) => {
    expect(() => assertConformsToRuntime(value)).toThrow(RuntimeConformanceError);
  });

  it('rejects missing defaultModel', () => {
    const r = fullRuntime() as Record<string, unknown>;
    delete r.defaultModel;
    expect(() => assertConformsToRuntime(r)).toThrow(/defaultModel/);
  });

  it('rejects empty defaultModel', () => {
    expect(() => assertConformsToRuntime({ ...fullRuntime(), defaultModel: '' })).toThrow(/defaultModel/);
  });

  it('rejects missing isAvailable', () => {
    const r = fullRuntime() as Record<string, unknown>;
    delete r.isAvailable;
    expect(() => assertConformsToRuntime(r)).toThrow(/isAvailable/);
  });

  it('rejects missing merge', () => {
    const r = fullRuntime() as Record<string, unknown>;
    delete r.merge;
    expect(() => assertConformsToRuntime(r)).toThrow(/merge/);
  });

  it('rejects a non-function prompt when present', () => {
    expect(() => assertConformsToRuntime({ ...fullRuntime(), prompt: 'nope' })).toThrow(/prompt/);
  });
});

describe('isConformingRuntime', () => {
  it('returns true/false instead of throwing', () => {
    expect(isConformingRuntime(fullRuntime())).toBe(true);
    expect(isConformingRuntime({})).toBe(false);
  });
});

