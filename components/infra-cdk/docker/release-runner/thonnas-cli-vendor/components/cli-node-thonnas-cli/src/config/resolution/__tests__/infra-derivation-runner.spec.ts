import { derivationInstanceMode } from '../infra-derivation-runner';

describe('derivationInstanceMode (FEAT-016 phase 4)', () => {
  it.each(['development', 'local'])('reads the checkout\'s allocated ports in %s', (env) => {
    expect(derivationInstanceMode(env)).toBe('read');
  });

  it.each(['beta', 'staging', 'production', 'prod', 'test', 'Development', ''])(
    'stays checkout-independent in %s',
    (env) => {
      expect(derivationInstanceMode(env)).toBe('none');
    },
  );

  it('stays checkout-independent when no environment is given', () => {
    expect(derivationInstanceMode(undefined)).toBe('none');
  });
});

