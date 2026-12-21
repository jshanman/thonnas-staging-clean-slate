import { buildInfraProviderCommandLine, shellQuoteInfraProviderArg } from '../infra-provider-shell';

describe('infra-provider-shell', () => {
  describe('shellQuoteInfraProviderArg', () => {
    it('leaves simple tokens unquoted on linux', () => {
      expect(shellQuoteInfraProviderArg('--env', 'linux')).toBe('--env');
      expect(shellQuoteInfraProviderArg('beta', 'linux')).toBe('beta');
      expect(shellQuoteInfraProviderArg('feature/feat-003', 'linux')).toBe('feature/feat-003');
    });

    it('single-quotes values with spaces on linux', () => {
      expect(shellQuoteInfraProviderArg('a b', 'linux')).toBe(`'a b'`);
    });

    it('escapes single quotes on linux', () => {
      expect(shellQuoteInfraProviderArg(`it's`, 'linux')).toBe(`'it'\\''s'`);
    });

    it('double-quotes tokens with spaces on win32', () => {
      expect(shellQuoteInfraProviderArg('a b', 'win32')).toBe('"a b"');
    });

    it('escapes double quotes on win32', () => {
      expect(shellQuoteInfraProviderArg('say "hi"', 'win32')).toBe('"say \\"hi\\""');
    });
  });

  describe('buildInfraProviderCommandLine', () => {
    it('returns prefix only when no args', () => {
      expect(buildInfraProviderCommandLine('npm run infra:plan --', [], 'linux')).toBe('npm run infra:plan --');
    });

    it('appends quoted forwarded args after prefix', () => {
      const line = buildInfraProviderCommandLine(
        'npm run infra:plan --',
        ['--env', 'beta', '--region', 'us-east-2'],
        'linux',
      );
      expect(line).toBe('npm run infra:plan -- --env beta --region us-east-2');
    });

    it('matches thonnas infra → infra-cdk: region + account-id (no cloud-account-id)', () => {
      // thonnas infra plan --env beta --infra-cdk:region=us-east-2 --infra-cdk:account-id=123456
      // → npm run infra:plan -- --env beta --region us-east-2 --account-id 123456
      // (CLI also forwards --project-root when run from repo root; omitted here)
      const forwarded = ['--region', 'us-east-2', '--account-id', '123456'];
      const line = buildInfraProviderCommandLine(
        'npm run infra:plan --',
        ['--env', 'beta', ...forwarded],
        'linux',
      );
      expect(line).toBe('npm run infra:plan -- --env beta --region us-east-2 --account-id 123456');
    });
  });
});

