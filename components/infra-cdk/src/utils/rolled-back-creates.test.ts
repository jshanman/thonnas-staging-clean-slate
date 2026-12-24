import { describe, expect, it, jest } from '@jest/globals';
import { clearRolledBackCreateSecrets } from './rolled-back-creates';

const tags = { 'thonnas:env': 'staging', 'thonnas:project': 'proj', 'thonnas:deploy-slug': 'feat1' };
const asTags = (t: Record<string, string>) => Object.entries(t).map(([Key, Value]) => ({ Key, Value }));

function clients(stacks: Record<string, { status: string; tags?: Record<string, string>; resources: Array<[string, string, string]> }>) {
  const deleted: string[] = [];
  const cfn = {
    send: jest.fn(async (cmd: any) => {
      const stack = stacks[cmd.input.StackName];
      if (!stack) throw new Error('does not exist');
      if (cmd.constructor.name === 'DescribeStacksCommand') return { Stacks: [{ StackStatus: stack.status, Tags: asTags(stack.tags ?? tags) }] };
      return { StackResources: stack.resources.map(([ResourceType, ResourceStatus, PhysicalResourceId]) => ({ ResourceType, ResourceStatus, PhysicalResourceId })) };
    }),
  };
  const secrets = { send: jest.fn(async (cmd: any) => void deleted.push(cmd.input.SecretId)) };
  return { deleted, clients: { cfn, secrets } as any };
}

describe('clearRolledBackCreateSecrets', () => {
  it('removes the secret a rolled-back first create left, and nothing else', async () => {
    const c = clients({
      Failed: { status: 'ROLLBACK_COMPLETE', resources: [['AWS::SecretsManager::Secret', 'DELETE_SKIPPED', 'arn:s1'], ['AWS::EC2::SecurityGroup', 'DELETE_COMPLETE', 'sg-1']] },
      Live: { status: 'UPDATE_ROLLBACK_COMPLETE', resources: [['AWS::SecretsManager::Secret', 'CREATE_COMPLETE', 'arn:live']] },
      Healthy: { status: 'CREATE_COMPLETE', resources: [['AWS::SecretsManager::Secret', 'CREATE_COMPLETE', 'arn:ok']] },
      Foreign: { status: 'ROLLBACK_COMPLETE', tags: { ...tags, 'thonnas:deploy-slug': 'other' }, resources: [['AWS::SecretsManager::Secret', 'DELETE_SKIPPED', 'arn:foreign']] },
    });
    const out = await clearRolledBackCreateSecrets(['Failed', 'Live', 'Healthy', 'Foreign', 'Missing'], tags, c.clients);
    expect(c.deleted).toEqual(['arn:s1']);
    expect(out.deleted).toEqual(['arn:s1']);
  });

  it('keeps the secret when the rollback also left a database behind', async () => {
    const c = clients({
      Db: { status: 'ROLLBACK_COMPLETE', resources: [['AWS::SecretsManager::Secret', 'DELETE_SKIPPED', 'arn:db-secret'], ['AWS::RDS::DBInstance', 'DELETE_SKIPPED', 'db-1']] },
    });
    const out = await clearRolledBackCreateSecrets(['Db'], tags, c.clients);
    expect(c.deleted).toEqual([]);
    expect(out.kept).toEqual(['arn:db-secret']);
  });
});

