import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  getRegisteredPostApplyHooks,
  registerPostApplyHook,
  resetPostApplyHooksForTest,
} from './post-apply-hooks';

describe('post-apply-hooks registry', () => {
  beforeEach(() => {
    resetPostApplyHooksForTest();
  });

  it('starts empty and accumulates registrations in order', () => {
    expect(getRegisteredPostApplyHooks()).toEqual([]);
    registerPostApplyHook({ stackName: 'StackA', type: 'enable-termination-protection' });
    registerPostApplyHook({ stackName: 'StackB', type: 'enable-termination-protection', description: 'b' });
    expect(getRegisteredPostApplyHooks()).toEqual([
      { stackName: 'StackA', type: 'enable-termination-protection' },
      { stackName: 'StackB', type: 'enable-termination-protection', description: 'b' },
    ]);
  });

  it('returns a copy, not the live array', () => {
    registerPostApplyHook({ stackName: 'StackA', type: 'enable-termination-protection' });
    const snapshot = getRegisteredPostApplyHooks();
    snapshot.push({ stackName: 'Injected', type: 'enable-termination-protection' });
    expect(getRegisteredPostApplyHooks()).toHaveLength(1);
  });

  it('reset clears all registered hooks', () => {
    registerPostApplyHook({ stackName: 'StackA', type: 'enable-termination-protection' });
    resetPostApplyHooksForTest();
    expect(getRegisteredPostApplyHooks()).toEqual([]);
  });
});

