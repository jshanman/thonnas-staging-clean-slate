import { describe, expect, it } from '@jest/globals';
import type { ProjectConfigFile } from '../utils/project-config';
import { getProjectConfigValue } from '../utils/project-config';
import { GeneratedConfigStore } from './generated-config-store';

describe('GeneratedConfigStore', () => {
  const env = 'beta';
  const componentKey = 'infra-cdk';
  const exportName = 'MY_GENERATED';
  const generatorType = 'uuid' as const;

  it('reads cached value from project config', () => {
    const projectConfig: ProjectConfigFile = {
      default: {},
      [env]: { [exportName]: 'cached-uuid' },
    };
    const store = new GeneratedConfigStore(projectConfig, env, { filterGroups: [] }, false);
    expect(store.get(componentKey, exportName, generatorType)).toBe('cached-uuid');
  });

  it('writes value into project config', () => {
    const projectConfig: ProjectConfigFile = { default: {}, [env]: {} };
    const store = new GeneratedConfigStore(projectConfig, env, { filterGroups: [] }, false);
    store.set(componentKey, exportName, 'new-value', generatorType);
    expect(getProjectConfigValue(projectConfig, env, exportName)).toBe('new-value');
  });

  it('bypassPersistentCache: get always misses', () => {
    const projectConfig: ProjectConfigFile = {
      default: {},
      [env]: { [exportName]: 'cached-uuid' },
    };
    const store = new GeneratedConfigStore(projectConfig, env, { filterGroups: [] }, true);
    expect(store.get(componentKey, exportName, generatorType)).toBeUndefined();
  });

  it('bypassPersistentCache: set is a no-op', () => {
    const projectConfig: ProjectConfigFile = { default: {}, [env]: {} };
    const store = new GeneratedConfigStore(projectConfig, env, { filterGroups: [] }, true);
    store.set(componentKey, exportName, 'should-not-persist', generatorType);
    expect(getProjectConfigValue(projectConfig, env, exportName)).toBeUndefined();
  });
});

