import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import type { ReleaseContext } from './context';

const mockEcsSend = jest.fn();
const mockEc2Send = jest.fn();
const mockWait = jest.fn(async () => ({ state: 'SUCCESS' }));

jest.mock('@aws-sdk/client-ecs', () => {
  const actual = jest.requireActual('@aws-sdk/client-ecs') as typeof import('@aws-sdk/client-ecs');
  return {
    ...actual,
    ECSClient: jest.fn().mockImplementation(() => ({ send: mockEcsSend })),
    waitUntilTasksStopped: (...args: Parameters<typeof mockWait>) => mockWait(...args),
  };
});

jest.mock('@aws-sdk/client-ec2', () => {
  const actual = jest.requireActual('@aws-sdk/client-ec2') as typeof import('@aws-sdk/client-ec2');
  return {
    ...actual,
    EC2Client: jest.fn().mockImplementation(() => ({ send: mockEc2Send })),
  };
});

import {
  dispatchReleaseRunnerCommand,
  readReleaseRunnerCommand,
  releaseManagedBinding,
  resolveGitContext,
  rollbackManagedBinding,
  type GitCliRunner,
} from './run-task-dispatcher';

const baseCtx: ReleaseContext = {
  projectRoot: '/tmp',
  env: 'staging',
  component: 'dbt-postgres',
  strategyKey: 'infra.db.relational',
};

// @intent Fake git -- same pattern as cfn-ownership.ts's AwsCliRunner tests: the function under
// test takes the runner as a parameter, so no child_process mocking is needed.
const fakeGitRunner: GitCliRunner = async (args) => {
  if (args[0] === 'remote') return 'https://github.com/acme/dbt-postgres.git';
  if (args[0] === 'rev-parse') return 'abc1234';
  throw new Error(`unexpected git args: ${args.join(' ')}`);
};

// @intent Default EC2 describe responses: a VPC, one private subnet, one SG -- matches what
// ReleaseRunnerStack actually creates (release-runner-stack.ts), resolved by naming convention.
function mockHealthyNetwork(): void {
  mockEc2Send.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
    if (command.constructor.name === 'DescribeVpcsCommand') {
      return { Vpcs: [{ VpcId: 'vpc-123' }] };
    }
    if (command.constructor.name === 'DescribeSubnetsCommand') {
      return { Subnets: [{ SubnetId: 'subnet-abc' }] };
    }
    if (command.constructor.name === 'DescribeSecurityGroupsCommand') {
      return { SecurityGroups: [{ GroupId: 'sg-xyz' }] };
    }
    throw new Error(`unexpected EC2 command ${command.constructor.name}`);
  });
}

describe('readReleaseRunnerCommand', () => {
  it('reads releaseCommand/seedCommand/rollbackCommand from ctx.extras, nested not sibling', () => {
    const ctx: ReleaseContext = {
      ...baseCtx,
      extras: { releaseCommand: 'thonnas db-migrate up', seedCommand: 'thonnas db-migrate seed', rollbackCommand: 'thonnas db-migrate down' },
    };
    expect(readReleaseRunnerCommand(ctx, 'release')).toBe('thonnas db-migrate up');
    expect(readReleaseRunnerCommand(ctx, 'seed')).toBe('thonnas db-migrate seed');
    expect(readReleaseRunnerCommand(ctx, 'rollback')).toBe('thonnas db-migrate down');
  });

  it('returns undefined when nothing is declared', () => {
    expect(readReleaseRunnerCommand(baseCtx, 'release')).toBeUndefined();
  });

  it('ignores a blank string as if nothing were declared', () => {
    const ctx: ReleaseContext = { ...baseCtx, extras: { releaseCommand: '   ' } };
    expect(readReleaseRunnerCommand(ctx, 'release')).toBeUndefined();
  });
});

describe('dispatchReleaseRunnerCommand', () => {
  beforeEach(() => {
    mockEcsSend.mockReset();
    mockEc2Send.mockReset();
    mockWait.mockReset();
    mockWait.mockImplementation(async () => ({ state: 'SUCCESS' }));
    mockHealthyNetwork();
  });

  it('succeeds when RunTask dispatches and the container exits 0', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [{ taskArn: 'arn:aws:ecs:task/1' }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ exitCode: 0 }] }] };
      }
      throw new Error(`unexpected ECS command ${command.constructor.name}`);
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up --db dbt-postgres', fakeGitRunner);
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('succeeded');
    expect(result.taskArn).toBe('arn:aws:ecs:task/1');
    expect(result.exitCode).toBe(0);
  });

  it('classifies a nonzero container exit code as command-failed, not dispatch-failed', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [{ taskArn: 'arn:aws:ecs:task/2' }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ exitCode: 1, reason: 'migration failed' }] }] };
      }
      throw new Error('unexpected');
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up --db dbt-postgres', fakeGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('command-failed');
    expect(result.exitCode).toBe(1);
    expect(result.message).toMatch(/migration failed/);
  });

  it('classifies a RunTask-level failure (e.g. no capacity) as dispatch-failed', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [], failures: [{ reason: 'RESOURCE:FARGATE' }] };
      }
      throw new Error('unexpected');
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('dispatch-failed');
    expect(result.message).toMatch(/RESOURCE:FARGATE/);
  });

  it('classifies a thrown RunTask call (e.g. invalid task def) as dispatch-failed', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        throw new Error('ClientException: task definition not found');
      }
      throw new Error('unexpected');
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('dispatch-failed');
    expect(result.message).toMatch(/task definition not found/);
  });

  it('classifies a container that never got an exit code (e.g. CannotPullContainerError) as dispatch-failed', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [{ taskArn: 'arn:aws:ecs:task/3' }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ reason: 'CannotPullContainerError' }] }] };
      }
      throw new Error('unexpected');
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('dispatch-failed');
    expect(result.message).toMatch(/CannotPullContainerError/);
  });

  it('fails closed (dispatch-failed) when the release-runner security group cannot be resolved', async () => {
    mockEc2Send.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'DescribeVpcsCommand') return { Vpcs: [{ VpcId: 'vpc-123' }] };
      if (command.constructor.name === 'DescribeSubnetsCommand') return { Subnets: [{ SubnetId: 'subnet-abc' }] };
      if (command.constructor.name === 'DescribeSecurityGroupsCommand') return { SecurityGroups: [] };
      throw new Error('unexpected');
    });
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('dispatch-failed');
    expect(result.message).toMatch(/no security group named/);
    expect(mockEcsSend).not.toHaveBeenCalled();
  });

  it('fails closed (dispatch-failed) when the git context cannot be resolved, before ever calling RunTask', async () => {
    const brokenGitRunner: GitCliRunner = async () => {
      throw new Error('fatal: not a git repository');
    };
    const result = await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', brokenGitRunner);
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('dispatch-failed');
    expect(result.message).toMatch(/not a git checkout/);
    expect(mockEcsSend).not.toHaveBeenCalled();
  });

  it('passes GIT_REMOTE_URL/GIT_REF, and GITHUB_TOKEN/THONNAS_REGISTRY_AUTH_TOKEN when set, as containerOverrides environment entries', async () => {
    const originalGithubToken = process.env.GITHUB_TOKEN;
    const originalRegistryToken = process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    process.env.GITHUB_TOKEN = 'gh-token-123';
    process.env.THONNAS_REGISTRY_AUTH_TOKEN = 'registry-token-456';
    try {
      mockEcsSend.mockImplementation(async (cmd: unknown) => {
        const command = cmd as { constructor: { name: string } };
        if (command.constructor.name === 'RunTaskCommand') {
          return { tasks: [{ taskArn: 'arn:aws:ecs:task/4' }], failures: [] };
        }
        if (command.constructor.name === 'DescribeTasksCommand') {
          return { tasks: [{ containers: [{ exitCode: 0 }] }] };
        }
        throw new Error('unexpected');
      });
      await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
      const runTaskCall = mockEcsSend.mock.calls.find(
        (call) => (call[0] as { constructor: { name: string } }).constructor.name === 'RunTaskCommand',
      );
      const input = (runTaskCall?.[0] as { input: { overrides: { containerOverrides: Array<{ environment: Array<{ name: string; value: string }> }> } } })
        .input;
      const environment = input.overrides.containerOverrides[0].environment;
      expect(environment).toEqual(
        expect.arrayContaining([
          { name: 'GIT_REMOTE_URL', value: 'https://github.com/acme/dbt-postgres.git' },
          { name: 'GIT_REF', value: 'abc1234' },
          { name: 'GITHUB_TOKEN', value: 'gh-token-123' },
          { name: 'THONNAS_REGISTRY_AUTH_TOKEN', value: 'registry-token-456' },
          { name: 'AWS_REGION', value: 'us-east-1' },
        ]),
      );
    } finally {
      process.env.GITHUB_TOKEN = originalGithubToken;
      process.env.THONNAS_REGISTRY_AUTH_TOKEN = originalRegistryToken;
    }
  });

  it('omits GITHUB_TOKEN/THONNAS_REGISTRY_AUTH_TOKEN entries entirely when unset, rather than passing them empty', async () => {
    const originalGithubToken = process.env.GITHUB_TOKEN;
    const originalRegistryToken = process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    delete process.env.GITHUB_TOKEN;
    delete process.env.THONNAS_REGISTRY_AUTH_TOKEN;
    try {
      mockEcsSend.mockImplementation(async (cmd: unknown) => {
        const command = cmd as { constructor: { name: string } };
        if (command.constructor.name === 'RunTaskCommand') {
          return { tasks: [{ taskArn: 'arn:aws:ecs:task/5' }], failures: [] };
        }
        if (command.constructor.name === 'DescribeTasksCommand') {
          return { tasks: [{ containers: [{ exitCode: 0 }] }] };
        }
        throw new Error('unexpected');
      });
      await dispatchReleaseRunnerCommand(baseCtx, 'release', 'thonnas db-migrate up', fakeGitRunner);
      const runTaskCall = mockEcsSend.mock.calls.find(
        (call) => (call[0] as { constructor: { name: string } }).constructor.name === 'RunTaskCommand',
      );
      const input = (runTaskCall?.[0] as { input: { overrides: { containerOverrides: Array<{ environment: Array<{ name: string; value: string }> }> } } })
        .input;
      const names = input.overrides.containerOverrides[0].environment.map((entry) => entry.name);
      expect(names).toEqual(['GIT_REMOTE_URL', 'GIT_REF', 'AWS_REGION']);
    } finally {
      process.env.GITHUB_TOKEN = originalGithubToken;
      process.env.THONNAS_REGISTRY_AUTH_TOKEN = originalRegistryToken;
    }
  });
});

describe('resolveGitContext', () => {
  it('resolves remoteUrl and ref from "git remote get-url origin" / "git rev-parse HEAD"', async () => {
    const result = await resolveGitContext('/some/project', fakeGitRunner);
    expect(result).toEqual({ remoteUrl: 'https://github.com/acme/dbt-postgres.git', ref: 'abc1234' });
  });

  it('returns an error (not a throw) when the project root has no "origin" remote or no HEAD', async () => {
    const emptyGitRunner: GitCliRunner = async () => '';
    const result = await resolveGitContext('/some/project', emptyGitRunner);
    expect(result).toEqual({ error: expect.stringMatching(/no git remote "origin"|no HEAD commit/) });
  });

  it('returns an error (not a throw) when the git CLI call itself fails', async () => {
    const brokenGitRunner: GitCliRunner = async () => {
      throw new Error('fatal: not a git repository (or any of the parent directories): .git');
    };
    const result = await resolveGitContext('/some/project', brokenGitRunner);
    expect(result).toEqual({ error: expect.stringMatching(/not a git checkout/) });
  });
});

describe('releaseManagedBinding', () => {
  beforeEach(() => {
    mockEcsSend.mockReset();
    mockEc2Send.mockReset();
    mockWait.mockReset();
    mockWait.mockImplementation(async () => ({ state: 'SUCCESS' }));
    mockHealthyNetwork();
  });

  function okEcs(): void {
    let call = 0;
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        call += 1;
        return { tasks: [{ taskArn: `arn:aws:ecs:task/${call}` }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ exitCode: 0 }] }] };
      }
      throw new Error('unexpected');
    });
  }

  it('stays a no-op when no releaseCommand is declared (zero behavior change)', async () => {
    const result = await releaseManagedBinding(baseCtx, 'rds-postgres', fakeGitRunner);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('noop');
    expect(mockEcsSend).not.toHaveBeenCalled();
  });

  it('dispatches releaseCommand, then seedCommand after it succeeds, in non-production', async () => {
    okEcs();
    const ctx: ReleaseContext = {
      ...baseCtx,
      env: 'staging',
      extras: { releaseCommand: 'thonnas db-migrate up', seedCommand: 'thonnas db-migrate seed' },
    };
    const result = await releaseManagedBinding(ctx, 'rds-postgres', fakeGitRunner);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('released');
    const runTaskCalls = mockEcsSend.mock.calls.filter(
      (call) => (call[0] as { constructor: { name: string } }).constructor.name === 'RunTaskCommand',
    );
    expect(runTaskCalls).toHaveLength(2);
  });

  it('never dispatches seedCommand in production, even if declared', async () => {
    okEcs();
    const ctx: ReleaseContext = {
      ...baseCtx,
      env: 'production',
      extras: { releaseCommand: 'thonnas db-migrate up', seedCommand: 'thonnas db-migrate seed' },
    };
    await releaseManagedBinding(ctx, 'rds-postgres', fakeGitRunner);
    const runTaskCalls = mockEcsSend.mock.calls.filter(
      (call) => (call[0] as { constructor: { name: string } }).constructor.name === 'RunTaskCommand',
    );
    expect(runTaskCalls).toHaveLength(1);
  });

  it('never dispatches seedCommand when releaseCommand itself fails', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [{ taskArn: 'arn:aws:ecs:task/1' }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ exitCode: 1, reason: 'boom' }] }] };
      }
      throw new Error('unexpected');
    });
    const ctx: ReleaseContext = {
      ...baseCtx,
      env: 'staging',
      extras: { releaseCommand: 'thonnas db-migrate up', seedCommand: 'thonnas db-migrate seed' },
    };
    const result = await releaseManagedBinding(ctx, 'rds-postgres', fakeGitRunner);
    expect(result.ok).toBe(false);
    const runTaskCalls = mockEcsSend.mock.calls.filter(
      (call) => (call[0] as { constructor: { name: string } }).constructor.name === 'RunTaskCommand',
    );
    expect(runTaskCalls).toHaveLength(1);
  });
});

describe('rollbackManagedBinding', () => {
  beforeEach(() => {
    mockEcsSend.mockReset();
    mockEc2Send.mockReset();
    mockWait.mockReset();
    mockWait.mockImplementation(async () => ({ state: 'SUCCESS' }));
    mockHealthyNetwork();
  });

  it('stays a no-op when no rollbackCommand is declared', async () => {
    const result = await rollbackManagedBinding(baseCtx, 'rds-postgres', fakeGitRunner);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('noop');
    expect(mockEcsSend).not.toHaveBeenCalled();
  });

  it('dispatches rollbackCommand through the identical RunTask mechanism', async () => {
    mockEcsSend.mockImplementation(async (cmd: unknown) => {
      const command = cmd as { constructor: { name: string } };
      if (command.constructor.name === 'RunTaskCommand') {
        return { tasks: [{ taskArn: 'arn:aws:ecs:task/9' }], failures: [] };
      }
      if (command.constructor.name === 'DescribeTasksCommand') {
        return { tasks: [{ containers: [{ exitCode: 0 }] }] };
      }
      throw new Error('unexpected');
    });
    const ctx: ReleaseContext = { ...baseCtx, extras: { rollbackCommand: 'thonnas db-migrate down' } };
    const result = await rollbackManagedBinding(ctx, 'rds-postgres', fakeGitRunner);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('released');
  });
});

