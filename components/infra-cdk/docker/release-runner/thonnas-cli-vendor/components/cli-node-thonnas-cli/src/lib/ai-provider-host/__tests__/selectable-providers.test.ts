import { getSelectableAiProviders } from '../selectable-providers';

describe('getSelectableAiProviders (marketplace seam)', () => {
  const providers = getSelectableAiProviders();

  it('returns a non-empty list', () => {
    expect(providers.length).toBeGreaterThan(0);
  });

  it('every descriptor is well-shaped (key/package/display_name strings)', () => {
    for (const p of providers) {
      expect(typeof p.key).toBe('string');
      expect(p.key.length).toBeGreaterThan(0);
      expect(typeof p.package).toBe('string');
      expect(p.package.startsWith('@thonnas/')).toBe(true);
      expect(typeof p.display_name).toBe('string');
      expect(p.display_name.length).toBeGreaterThan(0);
    }
  });

  it('keys are unique', () => {
    const keys = providers.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('contains identifiers only (no functions / runtime logic)', () => {
    for (const p of providers) {
      expect(Object.keys(p).sort()).toEqual(['display_name', 'key', 'package']);
      for (const value of Object.values(p)) {
        expect(typeof value).toBe('string');
      }
    }
  });
});

