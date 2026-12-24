import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Command } from 'commander';
import type { GlobalOptions } from '../../lib/types';
import type { InfraProviderInfo, ProviderScript } from '../infra/base';
import { InfraDestroyCommand } from '../infra/destroy';
import { InfraPlanCommand } from '../infra/plan';
import { buildHistoryProviderArgs, HistoryDispatch } from './history';
import { registerReleaseCommands, registerRollbackCommand } from './register';
import { deploySlugLabel, ReleaseCommand, ReleaseDispatch } from './release';

// @intent Pin --deploy-slug on release, rollback and history: parsing, env fallback, empty-slug rule, provider forwarding

type Call = { script: ProviderScript; args: string[]; deployContext?: { gitTag?: string; deploySlug?: string } };

const provider: InfraProviderInfo = {
  componentKey: 'infra-cdk',
  routeKey: 'infra-cdk',
  packageName: '@thonnas/infra-cdk',
  directory: '/tmp/provider',
  implementsStrategies: ['infra.cdk'],
  commandPrefixes: {
    plan: 'p',
    apply: 'a',
    destroy: 'd',
    release: 'r',
    rollback: 'rb',
    history: 'h',
  },
};

class CapturingRelease extends ReleaseDispatch {
  readonly calls: Call[] = [];
  protected async discoverInfraProviders(): Promise<InfraProviderInfo[]> {
    return [provider];
  }
  protected async runProviderScript(
    _provider: InfraProviderInfo,
    script: ProviderScript,
    args: string[],
    deployContext: { gitTag?: string; deploySlug?: string } | undefined,
  ): Promise<void> {
    this.calls.push({ script, args, deployContext });
  }
}

class CapturingHistory extends HistoryDispatch {
  readonly calls: Call[] = [];
  protected async discoverInfraProviders(): Promise<InfraProviderInfo[]> {
    return [provider];
  }
  protected async runProviderScript(
    _provider: InfraProviderInfo,
    script: ProviderScript,
    args: string[],
    deployContext: { gitTag?: string; deploySlug?: string } | undefined,
  ): Promise<void> {
    this.calls.push({ script, args, deployContext });
  }
}

const slugArg = (args: string[]): string | undefined => {
  const at = args.indexOf('--deploy-slug');
  return at === -1 ? undefined : args[at + 1];
};

const savedSlug = process.env.THONNAS_DEPLOY_SLUG;
beforeEach(() => {
  delete process.env.THONNAS_DEPLOY_SLUG;
});
afterEach(() => {
  if (savedSlug === undefined) delete process.env.THONNAS_DEPLOY_SLUG;
  else process.env.THONNAS_DEPLOY_SLUG = savedSlug;
  jest.restoreAllMocks();
});

describe('release --deploy-slug flag parsing', () => {
  // Run the real Commander wiring and capture what reaches the command class
  const parse = async (argv: string[]): Promise<Record<string, unknown>> => {
    const seen: Record<string, unknown>[] = [];
    jest.spyOn(ReleaseCommand.prototype, 'execute').mockImplementation(async function (this: ReleaseCommand) {
      seen.push((this as unknown as { commandOptions: Record<string, unknown> }).commandOptions);
    });
    const { HistoryCommand } = await import('./history');
    jest.spyOn(HistoryCommand.prototype, 'execute').mockImplementation(async function (this: unknown) {
      seen.push((this as { commandOptions: Record<string, unknown> }).commandOptions);
    });
    const program = new Command();
    program.name('thonnas').exitOverride();
    const deps = {
      getGlobalOpts: () => ({}) as GlobalOptions,
      handleCommandError: (error: unknown) => {
        throw error;
      },
    };
    registerReleaseCommands(program, deps);
    registerRollbackCommand(program, deps);
    await program.parseAsync(['node', 'thonnas', ...argv]);
    expect(seen).toHaveLength(1);
    return seen[0];
  };

  it('takes a slug on the default release command', async () => {
    expect((await parse(['release', '--env', 'staging', '--deploy-slug', 'feat1'])).deploySlug).toBe('feat1');
    expect((await parse(['release', '--env', 'staging', '--deploy-slug=feat1'])).deploySlug).toBe('feat1');
  });

  it('takes a slug on release run and release history', async () => {
    expect((await parse(['release', 'run', '--env', 'staging', '--deploy-slug', 'feat1'])).deploySlug).toBe('feat1');
    expect((await parse(['release', 'history', '--env', 'staging', '--deploy-slug', 'feat1'])).deploySlug).toBe('feat1');
  });

  it('takes a slug on rollback and runs it with the rollback hook', async () => {
    const spaced = await parse(['rollback', '--env', 'staging', '--release-id', 'rel-1', '--deploy-slug', 'feat1']);
    expect(spaced).toMatchObject({ env: 'staging', releaseId: 'rel-1', deploySlug: 'feat1', hook: 'rollback' });
    const joined = await parse(['rollback', '--env', 'staging', '--release-id', 'rel-1', '--deploy-slug=feat1']);
    expect(joined.deploySlug).toBe('feat1');
  });

  it('reads a bare or omitted flag on rollback like release does', async () => {
    // A bare flag must not swallow --release-id
    const bare = await parse(['rollback', '--env', 'staging', '--deploy-slug', '--release-id', 'rel-1']);
    expect(bare.deploySlug).toBe(true);
    expect(bare.releaseId).toBe('rel-1');
    expect((await parse(['rollback', '--env', 'staging', '--release-id', 'rel-1'])).deploySlug).toBeUndefined();
  });

  it('reads a bare flag as true and an omitted flag as undefined', async () => {
    expect((await parse(['release', '--env', 'staging', '--deploy-slug'])).deploySlug).toBe(true);
    expect((await parse(['release', '--env', 'staging'])).deploySlug).toBeUndefined();
    // A bare flag must not swallow the option after it
    const bare = await parse(['release', '--env', 'staging', '--deploy-slug', '--image-tag', 'v1']);
    expect(bare.deploySlug).toBe(true);
    expect(bare.imageTag).toBe('v1');
  });

  it('documents the flag on release, history and rollback', () => {
    const program = new Command();
    const deps = { getGlobalOpts: () => ({}) as GlobalOptions, handleCommandError: () => undefined };
    registerReleaseCommands(program, deps);
    const rollback = registerRollbackCommand(program, deps);
    expect(rollback.options.some((opt) => opt.long === '--deploy-slug' && opt.optional)).toBe(true);
    const release = program.commands.find((cmd) => cmd.name() === 'release');
    for (const name of ['run', 'history']) {
      const sub = release?.commands.find((cmd) => cmd.name() === name);
      expect(sub?.options.some((opt) => opt.long === '--deploy-slug' && opt.optional)).toBe(true);
    }
  });
});

describe('release provider dispatch with a deploy slug', () => {
  const run = async (hook: 'release' | 'rollback', deploySlug?: string): Promise<Call> => {
    const dispatch = new CapturingRelease({} as GlobalOptions);
    await dispatch.runProviderRelease('/proj', 'staging', undefined, undefined, 'v1', undefined, hook, 'rel-1', false, deploySlug);
    expect(dispatch.calls).toHaveLength(1);
    return dispatch.calls[0];
  };

  it('forwards --deploy-slug and THONNAS_DEPLOY_SLUG to release and rollback', async () => {
    for (const hook of ['release', 'rollback'] as const) {
      const call = await run(hook, 'feat1');
      expect(call.script).toBe(hook);
      expect(slugArg(call.args)).toBe('feat1');
      expect(call.deployContext).toEqual({ deploySlug: 'feat1' });
    }
  });

  it('leaves an unslugged release exactly as it was: no argument, no deploy context', async () => {
    const call = await run('release', undefined);
    expect(call.args).toEqual(['--env', 'staging', '--project-root', '/proj', '--image-tag', 'v1']);
    expect(call.deployContext).toBeUndefined();
  });

  it('keeps the slug on every target of a filtered release', async () => {
    const dispatch = new CapturingRelease({} as GlobalOptions);
    await dispatch.runProviderRelease('/proj', 'staging', { kind: 'component', key: 'api-go' }, 'infra.cdk', undefined, undefined, 'release', undefined, false, 'feat1');
    expect(slugArg(dispatch.calls[0].args)).toBe('feat1');
    expect(dispatch.calls[0].args).toEqual(expect.arrayContaining(['--target-component', 'api-go']));
  });

  it('rejects an invalid slug before the provider runs', async () => {
    const dispatch = new CapturingRelease({} as GlobalOptions);
    await expect(
      dispatch.runProviderRelease('/proj', 'staging', undefined, undefined, undefined, undefined, 'release', undefined, false, 'bad_slug'),
    ).rejects.toThrow(/Invalid deploy slug/);
    expect(dispatch.calls).toHaveLength(0);
  });
});

describe('ReleaseCommand slug resolution (flag, env fallback, empty rule)', () => {
  // Drive execute() up to the provider dispatch; everything after it is marketplace reporting
  const resolved = async (flag: string | boolean | undefined, hook: 'release' | 'rollback' = 'release'): Promise<unknown> => {
    const seen: unknown[] = [];
    jest.spyOn(ReleaseDispatch.prototype, 'runProviderRelease').mockImplementation(async (...args: unknown[]) => {
      seen.push(args[9]);
      throw new Error('stop-after-dispatch');
    });
    const cmd = new ReleaseCommand({
      env: 'staging',
      projectRoot: '/proj',
      dryRun: true,
      hook,
      releaseId: hook === 'rollback' ? 'rel-1' : undefined,
      deploySlug: flag,
    } as never);
    (cmd as unknown as { runPreflightChecks: () => Promise<void> }).runPreflightChecks = async () => undefined;
    await expect(cmd.execute()).rejects.toThrow('stop-after-dispatch');
    return seen[0];
  };

  it('uses the flag over THONNAS_DEPLOY_SLUG', async () => {
    process.env.THONNAS_DEPLOY_SLUG = 'from-env';
    expect(await resolved('from-flag')).toBe('from-flag');
  });

  it('falls back to THONNAS_DEPLOY_SLUG for an omitted or bare flag, on release and rollback', async () => {
    process.env.THONNAS_DEPLOY_SLUG = 'from-env';
    expect(await resolved(undefined)).toBe('from-env');
    expect(await resolved(true)).toBe('from-env');
    expect(await resolved(true, 'rollback')).toBe('from-env');
  });

  it('treats an empty, blank or all-separator slug as no slug', async () => {
    for (const empty of ['', '   ', '-', '--']) {
      delete process.env.THONNAS_DEPLOY_SLUG;
      expect(await resolved(empty)).toBeUndefined();
      process.env.THONNAS_DEPLOY_SLUG = empty;
      expect(await resolved(undefined)).toBeUndefined();
      expect(await resolved(true)).toBeUndefined();
    }
  });

  it('stops on an invalid slug from either source instead of releasing the unslugged env', async () => {
    const dispatched = jest.spyOn(ReleaseDispatch.prototype, 'runProviderRelease').mockResolvedValue(undefined);
    for (const setup of [() => ({ deploySlug: 'no_underscores' }), () => ((process.env.THONNAS_DEPLOY_SLUG = '9starts-with-digit'), {})]) {
      delete process.env.THONNAS_DEPLOY_SLUG;
      const cmd = new ReleaseCommand({ env: 'staging', projectRoot: '/proj', dryRun: true, ...setup() } as never);
      (cmd as unknown as { runPreflightChecks: () => Promise<void> }).runPreflightChecks = async () => undefined;
      await expect(cmd.execute()).rejects.toThrow(/Invalid deploy slug/);
    }
    expect(dispatched).not.toHaveBeenCalled();
  });
});

describe('release history with a deploy slug', () => {
  it('adds --deploy-slug only when there is a slug', () => {
    expect(buildHistoryProviderArgs('staging', '/proj')).toEqual(['--env', 'staging', '--project-root', '/proj']);
    expect(buildHistoryProviderArgs('staging', '/proj', 'feat1')).toEqual([
      '--env',
      'staging',
      '--project-root',
      '/proj',
      '--deploy-slug',
      'feat1',
    ]);
  });

  it('passes the slug to the provider history hook as argument and environment', async () => {
    const dispatch = new CapturingHistory({} as GlobalOptions);
    await dispatch.runProviderHistory('/proj', 'staging', undefined, 'feat1');
    expect(slugArg(dispatch.calls[0].args)).toBe('feat1');
    expect(dispatch.calls[0].deployContext).toEqual({ deploySlug: 'feat1' });
    const plain = new CapturingHistory({} as GlobalOptions);
    await plain.runProviderHistory('/proj', 'staging');
    expect(plain.calls[0].args).toEqual(['--env', 'staging', '--project-root', '/proj']);
    expect(plain.calls[0].deployContext).toBeUndefined();
  });
});

describe('deploySlugLabel', () => {
  it('adds nothing to operator messages without a slug', () => {
    expect(deploySlugLabel(undefined)).toBe('');
    expect(deploySlugLabel('feat1')).toBe(' deploy slug "feat1"');
  });
});

describe('infra plan and destroy fall back to THONNAS_DEPLOY_SLUG', () => {
  const capture = <T extends InfraPlanCommand | InfraDestroyCommand>(cmd: T): Call[] => {
    const calls: Call[] = [];
    const patched = cmd as unknown as Record<string, unknown>;
    patched.runPreflightChecks = async () => undefined;
    patched.discoverInfraProviders = async () => [provider];
    patched.runProviderScript = async (_p: unknown, script: ProviderScript, args: string[], deployContext: Call['deployContext']) => {
      calls.push({ script, args, deployContext });
    };
    return calls;
  };
  const base = { env: 'staging', projectRoot: '/proj', quiet: true } as never;

  it('destroy targets the slug from the environment when the flag is omitted', async () => {
    process.env.THONNAS_DEPLOY_SLUG = 'pr-42';
    const cmd = new InfraDestroyCommand(base);
    const calls = capture(cmd);
    await cmd.execute();
    expect(slugArg(calls[0].args)).toBe('pr-42');
    expect(calls[0].deployContext?.deploySlug).toBe('pr-42');
  });

  it('the flag still wins, and no slug anywhere adds no argument', async () => {
    process.env.THONNAS_DEPLOY_SLUG = 'pr-42';
    const flagged = new InfraPlanCommand({ ...(base as object), deploySlug: 'feat1' } as never);
    const flaggedCalls = capture(flagged);
    await flagged.execute();
    expect(slugArg(flaggedCalls[0].args)).toBe('feat1');

    process.env.THONNAS_DEPLOY_SLUG = '  ';
    const plain = new InfraPlanCommand(base);
    const plainCalls = capture(plain);
    await plain.execute();
    expect(plainCalls[0].args).not.toContain('--deploy-slug');
    expect(plainCalls[0].deployContext?.deploySlug).toBeUndefined();
  });
});

