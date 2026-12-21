/**
 * The public entry point exposes exactly what commands need.
 */

import * as api from '../index';

describe('prev-baseline public API', () => {
  it('exports the lifecycle and tag functions', () => {
    expect(typeof api.resolveBaseline).toBe('function');
    expect(typeof api.acquire).toBe('function');
    expect(typeof api.parseTagVersion).toBe('function');
    expect(typeof api.selectPreviousTag).toBe('function');
    expect(typeof api.resolvePreviousTag).toBe('function');
  });

  it('exports the on-disk layout constants', () => {
    expect(api.BASELINE_TMP_SUBDIR.replace(/\\/g, '/')).toBe('.thonnas/tmp/prev-baseline');
    expect(api.BASELINE_MARKER_FILE).toBe('baseline.marker.json');
    expect(api.BASELINE_TREE_DIR).toBe('tree');
  });
});

