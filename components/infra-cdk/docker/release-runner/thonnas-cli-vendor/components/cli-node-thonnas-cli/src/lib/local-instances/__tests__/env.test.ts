import { buildInstanceEnv } from '../env';
import { ResolvedInstance } from '../types';

const base: ResolvedInstance = { instance: 'demo-abc123', primary: false, root: '/p', registered: true };

describe('buildInstanceEnv', () => {
  it('adds only the name and primary flag when there are no ports', () => {
    expect(buildInstanceEnv(base)).toEqual({ THONNAS_INSTANCE: 'demo-abc123', THONNAS_INSTANCE_PRIMARY: 'false' });
  });

  it('exports ports that differ from their default', () => {
    const env = buildInstanceEnv({ ...base, ports: { WEB: 8180, API: 3000 }, portDefaults: { WEB: 8080, API: 3000 } });
    expect(env).toMatchObject({ WEB: '8180' });
    expect(env).not.toHaveProperty('API');
  });

  it('exports a port whose default is unknown', () => {
    expect(buildInstanceEnv({ ...base, ports: { WEB: 8080 } })).toMatchObject({ WEB: '8080' });
  });
});

