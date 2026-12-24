import { describe, expect, it } from '@jest/globals';
import path from 'node:path';
import { aggregateComponentMetadata } from '../aggregate';

// @intent Entries must carry the directory of the package/module that declares them (verify scripts and guides resolve against it)
const rootDir = path.join(path.sep, 'proj', 'components', 'api');
const moduleDir = path.join(rootDir, 'src', 'modules', 'tm-pay');

describe('aggregateComponentMetadata packageDir', () => {
  const config = [
    {
      componentKey: 'api',
      filePath: path.join(rootDir, 'thonnas-config.json'),
      data: { imports: [], exports: [{ name: 'REGION', sourceType: 'user-provided' }], internal: [{ name: 'LOCAL', sourceType: 'user-provided' }] },
    },
    {
      componentKey: 'api',
      moduleAlias: 'pay',
      filePath: path.join(moduleDir, 'thonnas-config.json'),
      data: { imports: [], exports: [{ name: 'MOD_CFG', sourceType: 'user-provided' }] },
    },
  ];
  const secrets = [
    {
      componentKey: 'api',
      filePath: path.join(rootDir, 'thonnas-secrets.json'),
      data: { imports: [], exports: [{ name: 'KEY', sourceType: 'user-provided' }], internal: [{ name: 'INT', sourceType: 'user-provided' }] },
    },
    {
      componentKey: 'api',
      componentAlias: undefined,
      moduleAlias: 'pay',
      filePath: path.join(moduleDir, 'thonnas-secrets.json'),
      data: { imports: [], exports: [{ name: 'MOD_KEY', sourceType: 'user-provided' }] },
    },
  ];

  const agg = aggregateComponentMetadata(config as never, secrets as never);

  it('records the root package dir on config exports and internals', () => {
    expect(agg.configExports.get('api')?.get('REGION')?.packageDir).toBe(rootDir);
    expect(agg.components.get('api')?.configInternal[0].packageDir).toBe(rootDir);
  });

  it('records the module dir on module-owned entries', () => {
    expect(agg.configExports.get('api')?.get('MOD_CFG')?.packageDir).toBe(moduleDir);
    expect(agg.secretExports.get('api')?.get('MOD_KEY')?.packageDir).toBe(moduleDir);
  });

  it('records the package dir on secret exports and internals', () => {
    expect(agg.secretExports.get('api')?.get('KEY')?.packageDir).toBe(rootDir);
    expect(agg.components.get('api')?.secretInternal[0].packageDir).toBe(rootDir);
  });

  it('keeps all other entry fields unchanged', () => {
    expect(agg.secretExports.get('api')?.get('KEY')).toMatchObject({ name: 'KEY', sourceType: 'user-provided' });
  });
});

