import { Command } from 'commander';
import { parseReleaseTarget, parseReleaseTargets, RELEASE_TARGET_ERROR } from './target';
import { resolveRuntimeStrategyKey } from './resolve-strategy';
import { assertRollbackReleaseId, selectReleaseProvider } from './release';
import { buildHistoryProviderArgs } from './history';
import { registerReleaseCommands } from './register';
import { assertEnvNotNamedRelease, RELEASE_ENV_FORBIDDEN_MESSAGE } from '../../lib/canonical-env';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('parseReleaseTarget', () => {
  it('treats omitted package flags as the full aggregator', () => {
    expect(parseReleaseTargets({})).toEqual([]);
  });

  it('rejects two package-kind flags', () => {
    expect(() => parseReleaseTarget({ targetComponent: 'a', lib: 'b' })).toThrow(RELEASE_TARGET_ERROR);
  });

  it('does not treat --component as package identity', () => {
    expect(parseReleaseTargets({ component: 'infra-cdk' } as { targetComponent?: string })).toEqual([]);
  });

  it('accepts exactly one --target-component', () => {
    expect(parseReleaseTarget({ targetComponent: 'api-nest' })).toEqual({
      kind: 'component',
      key: 'api-nest',
    });
  });

  it('accepts a comma list of --target-component keys', () => {
    expect(parseReleaseTargets({ targetComponent: 'fixture-web,fixture-db' })).toEqual([
      { kind: 'component', key: 'fixture-web' },
      { kind: 'component', key: 'fixture-db' },
    ]);
  });

  it('does not use cwd as identity', () => {
    const cwd = process.cwd();
    expect(parseReleaseTargets({})).toEqual([]);
    expect(process.cwd()).toBe(cwd);
  });
});

describe('assertEnvNotNamedRelease', () => {
  it('rejects env release', () => {
    expect(() => assertEnvNotNamedRelease('release')).toThrow(RELEASE_ENV_FORBIDDEN_MESSAGE);
  });
});

describe('selectReleaseProvider', () => {
  it('rejects providers that omit infra_provider.release', () => {
    expect(() =>
      selectReleaseProvider(
        [{ commandPrefixes: {}, implementsStrategies: ['infra.container.simple-vm'] }],
        'infra.container.simple-vm',
      ),
    ).toThrow(/infra_provider\.release/);
  });

  it('selects the provider that implements the strategy and exposes release', () => {
    const mock = {
      commandPrefixes: { release: 'npm run infra:release --' },
      implementsStrategies: ['infra.website.static'],
    };
    expect(selectReleaseProvider([mock], 'infra.website.static')).toBe(mock);
  });
});

describe('assertRollbackReleaseId', () => {
  it('throws when --release-id is omitted', () => {
    expect(() => assertRollbackReleaseId(undefined)).toThrow(/thonnas release history/);
    expect(() => assertRollbackReleaseId('')).toThrow(/--release-id/);
  });

  it('returns a trimmed id', () => {
    expect(assertRollbackReleaseId('  abc  ')).toBe('abc');
  });
});

describe('buildHistoryProviderArgs', () => {
  it('forwards --env and optional --project-root', () => {
    expect(buildHistoryProviderArgs('staging')).toEqual(['--env', 'staging']);
    expect(buildHistoryProviderArgs('staging', '/tmp/proj')).toEqual([
      '--env',
      'staging',
      '--project-root',
      '/tmp/proj',
    ]);
  });
});

describe('resolveRuntimeStrategyKey', () => {
  it('prefers staging overlay over default', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-release-'));
    fs.writeFileSync(
      path.join(dir, 'thonnas-infra.json'),
      JSON.stringify({
        default: { strategies: { runtime: { key: 'infra.container.simple-vm' } } },
        staging: { strategies: { runtime: { key: 'infra.container.managed-host' } } },
      }),
    );
    expect(resolveRuntimeStrategyKey(dir, 'staging')).toBe('infra.container.managed-host');
    expect(resolveRuntimeStrategyKey(dir, 'beta')).toBe('infra.container.simple-vm');
  });

  it('selects infra.scheduled-job for a scheduler component (jobs slot)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-release-'));
    fs.writeFileSync(path.join(dir, 'thonnas-infra.json'), JSON.stringify({ default: { strategies: { jobs: { key: 'infra.scheduled-job' } } } }));
    expect(resolveRuntimeStrategyKey(dir, 'staging')).toBe('infra.scheduled-job');
  });

  it('prefers staging website.static over default simple-vm', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-release-'));
    fs.writeFileSync(
      path.join(dir, 'thonnas-infra.json'),
      JSON.stringify({
        default: { strategies: { runtime: { key: 'infra.container.simple-vm' } } },
        staging: { strategies: { staticSite: { key: 'infra.website.static' } } },
      }),
    );
    expect(resolveRuntimeStrategyKey(dir, 'staging')).toBe('infra.website.static');
    expect(resolveRuntimeStrategyKey(dir, 'beta')).toBe('infra.container.simple-vm');
  });
});

describe('registerReleaseCommands', () => {
  const attach = (): Command => {
    const program = new Command();
    program.name('thonnas').exitOverride();
    registerReleaseCommands(program, {
      getGlobalOpts: () => ({}) as never,
      handleCommandError: () => undefined,
    });
    return program;
  };

  it('nests history under release and omits a top-level history verb', () => {
    const program = attach();
    expect(program.commands.map((cmd) => cmd.name())).not.toContain('history');
    const release = program.commands.find((cmd) => cmd.name() === 'release');
    expect(release).toBeDefined();
    expect(release?.commands.map((cmd) => cmd.name())).toContain('history');
    const history = release?.commands.find((cmd) => cmd.name() === 'history');
    expect(history?.options.some((opt) => opt.long === '--env')).toBe(true);
  });

  it('describes release history --help without a top-level history command', () => {
    const program = attach();
    const top = program.helpInformation();
    expect(top).toMatch(/release/);
    expect(top).not.toMatch(/^\s+history\b/m);
    const history = program.commands
      .find((cmd) => cmd.name() === 'release')
      ?.commands.find((cmd) => cmd.name() === 'history');
    expect(history?.helpInformation()).toMatch(/SSM/);
    expect(history?.helpInformation()).toMatch(/--env/);
  });
});

