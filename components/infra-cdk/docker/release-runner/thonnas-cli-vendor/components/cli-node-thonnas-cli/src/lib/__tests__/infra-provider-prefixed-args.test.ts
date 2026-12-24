import { buildInfraProviderCommandLine } from '../infra-provider-shell';
import {
  tryParseInfraProviderPrefixedArg,
  preprocessArgvForInfraProviderArgs,
  getThonnasCliUserArgIndex,
  validateInfraProviderPrefixedArgs,
  buildForwardedArgsForProviderRoute,
  takePendingInfraProviderPrefixedArgs,
  setPendingInfraProviderPrefixedArgs,
} from '../infra-provider-prefixed-args';

describe('infra-provider-prefixed-args', () => {
  beforeEach(() => {
    setPendingInfraProviderPrefixedArgs([]);
  });

  describe('tryParseInfraProviderPrefixedArg', () => {
    it('parses npm-style provider flag', () => {
      expect(tryParseInfraProviderPrefixedArg('--infra-cdk:region=us-east-1')).toEqual({
        raw: '--infra-cdk:region=us-east-1',
        providerKey: 'infra-cdk',
        argKey: 'region',
        value: 'us-east-1',
      });
    });

    it('parses account-id and preserves value with equals signs', () => {
      expect(tryParseInfraProviderPrefixedArg('--infra-cdk:account-id=123456789012')).toEqual({
        raw: '--infra-cdk:account-id=123456789012',
        providerKey: 'infra-cdk',
        argKey: 'account-id',
        value: '123456789012',
      });
      expect(tryParseInfraProviderPrefixedArg('--p:k=a=b')).toEqual({
        raw: '--p:k=a=b',
        providerKey: 'p',
        argKey: 'k',
        value: 'a=b',
      });
    });

    it('returns null for non-matching tokens', () => {
      expect(tryParseInfraProviderPrefixedArg('--env')).toBeNull();
      expect(tryParseInfraProviderPrefixedArg('--region=us-east-1')).toBeNull();
      expect(tryParseInfraProviderPrefixedArg('beta')).toBeNull();
    });
  });

  describe('getThonnasCliUserArgIndex', () => {
    it('returns 2 for node + script + infra', () => {
      expect(
        getThonnasCliUserArgIndex(['node', '/bin/thonnas.js', 'infra', 'plan', '--env', 'beta']),
      ).toBe(2);
    });

    it('returns 1 for single-executable argv (infra at argv[1])', () => {
      expect(getThonnasCliUserArgIndex(['C:\\thonnas.exe', 'infra', 'destroy', '--env', 'beta'])).toBe(1);
    });
  });

  describe('preprocessArgvForInfraProviderArgs', () => {
    it('strips prefixed args only for infra plan|apply|destroy and sets pending', () => {
      const argv = ['node', 'thonnas', 'infra', 'apply', '--env', 'beta', '--infra-cdk:region=x', '--image-tag', 'ex.com'];
      const out = preprocessArgvForInfraProviderArgs(argv);
      expect(out).toEqual(['node', 'thonnas', 'infra', 'apply', '--env', 'beta', '--image-tag', 'ex.com']);
      const pending = takePendingInfraProviderPrefixedArgs();
      expect(pending).toHaveLength(1);
      expect(pending[0].providerKey).toBe('infra-cdk');
      expect(pending[0].argKey).toBe('region');
      expect(pending[0].value).toBe('x');
    });

    it('strips --provider:key value (space-separated) and works for SEA argv', () => {
      const argv = [
        'C:\\thonnas.exe',
        'infra',
        'destroy',
        '--env',
        'beta',
        '--infra-cdk:region',
        'us-east-2',
      ];
      const out = preprocessArgvForInfraProviderArgs(argv);
      expect(out).toEqual(['C:\\thonnas.exe', 'infra', 'destroy', '--env', 'beta']);
      const pending = takePendingInfraProviderPrefixedArgs();
      expect(pending).toHaveLength(1);
      expect(pending[0].argKey).toBe('region');
      expect(pending[0].value).toBe('us-east-2');
      expect(pending[0].raw).toBe('--infra-cdk:region us-east-2');
    });

    it('throws when --provider:key is followed by another flag (use =value)', () => {
      const argv = ['node', 'cli.js', 'infra', 'plan', '--infra-cdk:region', '--env', 'beta'];
      expect(() => preprocessArgvForInfraProviderArgs(argv)).toThrow(/value required/);
    });

    it('does not strip for other commands', () => {
      const argv = ['node', 'thonnas', 'list', '--infra-cdk:region=x'];
      const out = preprocessArgvForInfraProviderArgs(argv);
      expect(out).toEqual(argv);
      expect(takePendingInfraProviderPrefixedArgs()).toEqual([]);
    });

    it('leaves argv unchanged when not infra', () => {
      const argv = ['node', 'thonnas', 'infra', 'plan'];
      preprocessArgvForInfraProviderArgs(argv);
      expect(takePendingInfraProviderPrefixedArgs()).toEqual([]);
    });
  });

  describe('validateInfraProviderPrefixedArgs', () => {
    it('throws with instruction when prefix unknown', () => {
      const entries = [
        tryParseInfraProviderPrefixedArg('--unknown:region=us-east-1')!,
      ];
      expect(() =>
        validateInfraProviderPrefixedArgs(entries, [{ componentKey: 'infra-cdk', routeKey: 'infra-cdk' }]),
      ).toThrow(/Unknown infra provider prefix "unknown"/);
      expect(() =>
        validateInfraProviderPrefixedArgs(entries, [{ componentKey: 'infra-cdk', routeKey: 'infra-cdk' }]),
      ).toThrow(/thonnas\.infra_provider\.key/);
    });

    it('passes when prefix matches routeKey', () => {
      validateInfraProviderPrefixedArgs(
        [tryParseInfraProviderPrefixedArg('--infra-cdk:region=us-east-1')!],
        [{ componentKey: 'infra-cdk', routeKey: 'infra-cdk' }],
      );
    });
  });

  describe('buildForwardedArgsForProviderRoute', () => {
    it('forwards only matching provider and maps to --key value', () => {
      const entries = [
        tryParseInfraProviderPrefixedArg('--infra-cdk:region=us-east-1')!,
        tryParseInfraProviderPrefixedArg('--other:x=1')!,
        tryParseInfraProviderPrefixedArg('--infra-cdk:account-id=123')!,
      ];
      expect(buildForwardedArgsForProviderRoute(entries, 'infra-cdk')).toEqual([
        '--region',
        'us-east-1',
        '--account-id',
        '123',
      ]);
      expect(buildForwardedArgsForProviderRoute(entries, 'other')).toEqual(['--x', '1']);
    });

    it('last duplicate arg key wins', () => {
      const entries = [
        tryParseInfraProviderPrefixedArg('--infra-cdk:region=a')!,
        tryParseInfraProviderPrefixedArg('--infra-cdk:region=b')!,
      ];
      expect(buildForwardedArgsForProviderRoute(entries, 'infra-cdk')).toEqual(['--region', 'b']);
    });

    it('end-to-end: scoped flags become npm argv for infra-cdk plan prefix', () => {
      const entries = [
        tryParseInfraProviderPrefixedArg('--infra-cdk:region=us-east-2')!,
        tryParseInfraProviderPrefixedArg('--infra-cdk:account-id=123456')!,
      ];
      const forwarded = buildForwardedArgsForProviderRoute(entries, 'infra-cdk');
      const line = buildInfraProviderCommandLine('npm run infra:plan --', ['--env', 'beta', ...forwarded], 'linux');
      expect(line).toBe('npm run infra:plan -- --env beta --region us-east-2 --account-id 123456');
    });
  });
});

