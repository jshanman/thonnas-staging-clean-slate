import { describe, expect, it } from '@jest/globals';
import { groupVerifyTargets } from '../group';

describe('groupVerifyTargets', () => {
  it('shares one run between entries pointing at the same script', () => {
    const groups = groupVerifyTargets([
      { id: 'a', packageDir: '/p', verify: 'scripts/v.js' },
      { id: 'b', packageDir: '/p', verify: { script: 'scripts/v.js', timeoutSeconds: 90 } },
      { id: 'c', packageDir: '/p', verify: 'scripts/other.js' },
      { id: 'd', packageDir: '/p', verify: undefined },
    ]);
    expect(groups).toHaveLength(2);
    const shared = groups.find((g) => g.script === 'scripts/v.js')!;
    expect(shared.memberIds).toEqual(['a', 'b']);
    expect(shared.timeoutSeconds).toBe(90);
  });
  it('does not merge entries of different component instances that share a package dir', () => {
    const groups = groupVerifyTargets([
      { id: 'a', packageDir: '/p', instanceKey: 'api', verify: 'v.js' },
      { id: 'b', packageDir: '/p', instanceKey: 'api-eu', verify: 'v.js' },
    ]);
    expect(groups).toHaveLength(2);
  });
  it('does not merge the same script name from different packages', () => {
    const groups = groupVerifyTargets([
      { id: 'a', packageDir: '/p1', verify: 'v.js' },
      { id: 'b', packageDir: '/p2', verify: 'v.js' },
    ]);
    expect(groups).toHaveLength(2);
  });
});

