import { describe, expect, it, jest } from '@jest/globals';
import {
  configSecretPrefixes,
  databasesWithoutProvenOwner,
  findSurvivingDatabases,
  purgeLeftovers,
  purgeVpcBoundResources,
  vpcBoundRetained,
  type PurgeClients,
} from './purge-leftovers';

const sent = (send: jest.Mock) => send.mock.calls.map(([cmd]) => (cmd as { constructor: { name: string }; input: any }));

function makeClients(opts: { secretNames?: string[] } = {}) {
  const ec2 = {
    send: jest.fn(async (cmd: any) => {
      const name = cmd.constructor.name;
      if (name === 'DescribeInstancesCommand') {
        return {
          Reservations: [
            { Instances: [{ State: { Name: 'running' }, BlockDeviceMappings: [{ Ebs: { VolumeId: 'vol-1' } }] }] },
          ],
        };
      }
      return {};
    }),
  };
  const secrets = {
    send: jest.fn(async (cmd: any) => {
      if (cmd.constructor.name === 'ListSecretsCommand') {
        return { SecretList: (opts.secretNames ?? []).map((n) => ({ Name: n, ARN: `arn:${n}` })) };
      }
      return {};
    }),
  };
  const waitInstanceTerminated = jest.fn(async (_id: string) => undefined);
  return { ec2, secrets, waitInstanceTerminated, clients: { ec2, secrets, waitInstanceTerminated } as unknown as PurgeClients };
}

describe('configSecretPrefixes', () => {
  it('uses slug namespace, or per-component prefixes when unslugged', () => {
    expect(configSecretPrefixes('staging', 'My Proj', 'feat1')).toEqual(['myproj/staging/feat1/']);
    expect(configSecretPrefixes('staging', 'proj', undefined, ['api', 'db', 'api'])).toEqual(['proj/staging/api/', 'proj/staging/db/']);
    expect(configSecretPrefixes('staging', undefined, 'feat1')).toEqual([]);
  });
});

describe('purgeLeftovers', () => {
  it('terminates a retained instance with protection off, then deletes its leftover volume', async () => {
    const { clients, ec2, waitInstanceTerminated } = makeClients();
    const result = await purgeLeftovers(
      { env: 'staging', retained: [{ stackName: 'S', logicalId: 'I', resourceType: 'AWS::EC2::Instance', physicalResourceId: 'i-1' }], sweepConfigSecrets: true },
      clients,
    );
    expect(sent(ec2.send as jest.Mock).map((c) => c.constructor.name)).toEqual([
      'DescribeInstancesCommand',
      'ModifyInstanceAttributeCommand',
      'TerminateInstancesCommand',
      'DeleteVolumeCommand',
    ]);
    expect(waitInstanceTerminated).toHaveBeenCalledWith('i-1');
    expect(result.deleted).toEqual(['instance i-1', 'volume vol-1']);
  });

  it('force-deletes retained secrets and only config secrets under the env prefixes', async () => {
    const { clients, secrets } = makeClients({
      secretNames: ['staging/api-nest/KEY', 'proj/staging/x/KEY', 'proj/dev/x/KEY', 'other/staging/x/KEY'],
    });
    const result = await purgeLeftovers(
      {
        env: 'staging',
        project: 'proj',
        componentKeys: ['x'],
        retained: [{ stackName: 'S', logicalId: 'Sec', resourceType: 'AWS::SecretsManager::Secret', physicalResourceId: 'arn:retained' }],
        sweepConfigSecrets: true,
      },
      clients,
    );
    const deletes = sent(secrets.send as jest.Mock).filter((c) => c.constructor.name === 'DeleteSecretCommand');
    expect(deletes.map((c) => c.input.SecretId)).toEqual(['arn:retained', 'arn:proj/staging/x/KEY']);
    expect(deletes.every((c) => c.input.ForceDeleteWithoutRecovery === true)).toBe(true);
    expect(result.failed).toEqual([]);
  });

  it('sweeps only the slug namespace for a slugged deploy, leaving sibling slugs and unslugged secrets', async () => {
    const { clients, secrets } = makeClients({
      secretNames: ['proj/staging/feat1/api/KEY', 'proj/staging/feat2/api/KEY', 'proj/staging/api/KEY'],
    });
    await purgeLeftovers(
      { env: 'staging', project: 'proj', deploySlug: 'feat1', componentKeys: ['api'], retained: [], sweepConfigSecrets: true },
      clients,
    );
    const deleted = sent(secrets.send as jest.Mock)
      .filter((c) => c.constructor.name === 'DeleteSecretCommand')
      .map((c) => c.input.SecretId);
    expect(deleted).toEqual(['arn:proj/staging/feat1/api/KEY']);
  });

  it('unslugged sweep uses known component prefixes so it never touches slugged siblings', async () => {
    const { clients, secrets } = makeClients({
      secretNames: ['proj/staging/api/KEY', 'proj/staging/feat1/api/KEY'],
    });
    await purgeLeftovers(
      { env: 'staging', project: 'proj', componentKeys: ['api'], retained: [], sweepConfigSecrets: true },
      clients,
    );
    const deleted = sent(secrets.send as jest.Mock)
      .filter((c) => c.constructor.name === 'DeleteSecretCommand')
      .map((c) => c.input.SecretId);
    expect(deleted).toEqual(['arn:proj/staging/api/KEY']);
  });

  it('does not sweep config secrets on a partial destroy', async () => {
    const { clients, secrets } = makeClients({ secretNames: ['proj/staging/x/KEY'] });
    await purgeLeftovers({ env: 'staging', project: 'proj', retained: [], sweepConfigSecrets: false }, clients);
    expect(secrets.send).not.toHaveBeenCalled();
  });

  it('deletes retained ECR repositories (with their images) and log groups of the deployment', async () => {
    const { clients } = makeClients();
    const ecr = jest.fn(async () => ({}));
    const logs = jest.fn(async () => ({}));
    const result = await purgeLeftovers(
      {
        env: 'staging',
        retained: [
          { stackName: 'S', logicalId: 'R', resourceType: 'AWS::ECR::Repository', physicalResourceId: 'proj/staging-api-go' },
          { stackName: 'S', logicalId: 'L', resourceType: 'AWS::Logs::LogGroup', physicalResourceId: '/thonnas/ProjStaging/api-go' },
        ],
        sweepConfigSecrets: false,
      },
      { ...clients, ecr: { send: ecr } as never, logs: { send: logs } as never },
    );
    expect(sent(ecr)[0].input).toEqual({ repositoryName: 'proj/staging-api-go', force: true });
    expect(sent(logs)[0].input).toEqual({ logGroupName: '/thonnas/ProjStaging/api-go' });
    expect(result.deleted).toEqual(['ecr repository proj/staging-api-go', 'log group /thonnas/ProjStaging/api-go']);
    expect(result.failed).toEqual([]);
  });

  it('never deletes retained types it has no handler for (search domains, buckets)', async () => {
    const { clients } = makeClients();
    const result = await purgeLeftovers(
      { env: 'staging', retained: [{ stackName: 'S', logicalId: 'D', resourceType: 'AWS::OpenSearchService::Domain', physicalResourceId: 'dom-1' }], sweepConfigSecrets: true },
      clients,
    );
    expect(result.deleted).toEqual([]);
    expect(result.skipped[0]).toContain('not purged automatically');
  });

  it('records a failure instead of throwing', async () => {
    const { clients, ec2 } = makeClients();
    (ec2.send as jest.Mock).mockImplementationOnce(async () => {
      throw new Error('denied');
    });
    const result = await purgeLeftovers(
      { env: 'staging', retained: [{ stackName: 'S', logicalId: 'V', resourceType: 'AWS::EC2::Volume', physicalResourceId: 'vol-9' }], sweepConfigSecrets: true },
      clients,
    );
    expect(result.failed).toEqual(['volume vol-9: denied']);
  });
});

describe('purgeVpcBoundResources', () => {
  const retained = (resourceType: string, physicalResourceId: string) => ({ stackName: 'S', logicalId: 'L', resourceType, physicalResourceId });
  const names = (send: jest.Mock) => send.mock.calls.map(([cmd]) => `${(cmd as any).constructor.name}:${JSON.stringify((cmd as any).input)}`);

  const both = { instances: true, databases: true };

  it('never touches a database unless databases were explicitly asked for (--purge alone must not lose data)', async () => {
    const { clients, ec2 } = makeClients();
    const rds = { send: jest.fn(async (_cmd: any) => ({})) };
    const docdb = { send: jest.fn(async (_cmd: any) => ({})) };
    const result = await purgeVpcBoundResources(
      [retained('AWS::RDS::DBInstance', 'pg-1'), retained('AWS::DocDB::DBCluster', 'doc'), retained('AWS::DocDB::DBInstance', 'doc-a'), retained('AWS::EC2::Instance', 'i-1')],
      { ...clients, rds, docdb } as unknown as PurgeClients,
      { instances: true, databases: false },
    );
    expect(rds.send).not.toHaveBeenCalled();
    expect(docdb.send).not.toHaveBeenCalled();
    expect(ec2.send).toHaveBeenCalled();
    expect(result.deleted).toEqual(['instance i-1', 'volume vol-1']);
  });

  it('picks only the retained types that live in the VPC', () => {
    const all = [retained('AWS::RDS::DBInstance', 'db'), retained('AWS::SecretsManager::Secret', 's'), retained('AWS::S3::Bucket', 'b'), retained('AWS::DocDB::DBCluster', 'c')];
    expect(vpcBoundRetained(all).map((r) => r.physicalResourceId)).toEqual(['db', 'c']);
  });

  it('turns off deletion protection, deletes RDS without a final snapshot, and waits until it is gone', async () => {
    const { clients } = makeClients();
    const rds = { send: jest.fn(async (_cmd: any) => ({})) };
    const waitDatabaseGone = jest.fn(async (_kind: string, _id: string) => undefined);
    const result = await purgeVpcBoundResources([retained('AWS::RDS::DBInstance', 'pg-1')], { ...clients, rds, waitDatabaseGone } as unknown as PurgeClients, both);
    expect(names(rds.send as jest.Mock)).toEqual([
      'ModifyDBInstanceCommand:{"DBInstanceIdentifier":"pg-1","DeletionProtection":false,"ApplyImmediately":true}',
      'DeleteDBInstanceCommand:{"DBInstanceIdentifier":"pg-1","SkipFinalSnapshot":true,"DeleteAutomatedBackups":true}',
    ]);
    expect(waitDatabaseGone).toHaveBeenCalledWith('rds-instance', 'pg-1');
    expect(result).toEqual({ deleted: ['rds instance pg-1'], skipped: [], failed: [] });
  });

  it('deletes DocumentDB member instances before the cluster, and does not delete a member twice', async () => {
    const { clients } = makeClients();
    const docdb = {
      send: jest.fn(async (cmd: any) =>
        cmd.constructor.name === 'DescribeDBClustersCommand'
          ? { DBClusters: [{ DBClusterMembers: [{ DBInstanceIdentifier: 'doc-a' }, { DBInstanceIdentifier: 'doc-b' }] }] }
          : {},
      ),
    };
    const waitDatabaseGone = jest.fn(async (_kind: string, _id: string) => undefined);
    const result = await purgeVpcBoundResources(
      [retained('AWS::DocDB::DBInstance', 'doc-a'), retained('AWS::DocDB::DBCluster', 'doc')],
      { ...clients, docdb, waitDatabaseGone } as unknown as PurgeClients,
      both,
    );
    expect((docdb.send as jest.Mock).mock.calls.map(([cmd]) => (cmd as any).constructor.name)).toEqual([
      'DescribeDBClustersCommand',
      'DeleteDBInstanceCommand',
      'DeleteDBInstanceCommand',
      'ModifyDBClusterCommand',
      'DeleteDBClusterCommand',
    ]);
    expect(waitDatabaseGone).toHaveBeenCalledWith('docdb-cluster', 'doc');
    expect(result.deleted).toEqual(['docdb instance doc-a', 'docdb instance doc-b', 'docdb cluster doc']);
    expect(result.failed).toEqual([]);
  });

  it('reports a database that is already gone as skipped and a real error as failed', async () => {
    const { clients } = makeClients();
    const rds = {
      send: jest.fn(async (cmd: any) => {
        const error = new Error(cmd.input.DBInstanceIdentifier === 'gone' ? 'not found' : 'AccessDenied');
        error.name = cmd.input.DBInstanceIdentifier === 'gone' ? 'DBInstanceNotFoundFault' : 'AccessDeniedException';
        throw error;
      }),
    };
    const result = await purgeVpcBoundResources(
      [retained('AWS::RDS::DBInstance', 'gone'), retained('AWS::RDS::DBInstance', 'locked')],
      { ...clients, rds } as unknown as PurgeClients,
      both,
    );
    expect(result.skipped).toEqual(['rds instance gone (already gone)']);
    expect(result.failed).toEqual(['rds instance locked: AccessDenied']);
  });
});

describe('purgeLeftovers database leftovers', () => {
  it('deletes retained subnet groups after the stacks and leaves databases to the pre-destroy pass', async () => {
    const { clients } = makeClients();
    const rds = { send: jest.fn(async (_cmd: any) => ({})) };
    const docdb = { send: jest.fn(async (_cmd: any) => ({})) };
    const result = await purgeLeftovers(
      {
        env: 'staging',
        sweepConfigSecrets: false,
        retained: [
          { stackName: 'S', logicalId: 'A', resourceType: 'AWS::RDS::DBSubnetGroup', physicalResourceId: 'pg-subnets' },
          { stackName: 'S', logicalId: 'B', resourceType: 'AWS::DocDB::DBSubnetGroup', physicalResourceId: 'doc-subnets' },
          { stackName: 'S', logicalId: 'C', resourceType: 'AWS::RDS::DBInstance', physicalResourceId: 'pg-1' },
        ],
      },
      { ...clients, rds, docdb } as unknown as PurgeClients,
    );
    expect(result.deleted).toEqual(['db subnet group pg-subnets', 'db subnet group doc-subnets']);
    expect(rds.send).toHaveBeenCalledTimes(1);
    expect(docdb.send).toHaveBeenCalledTimes(1);
  });
});

describe('findSurvivingDatabases', () => {
  it('reports only live databases created by this env\'s stacks', async () => {
    const cfnTag = (stackName: string) => [{ Key: 'aws:cloudformation:stack-name', Value: stackName }];
    const rds = {
      send: jest.fn(async (cmd: any) =>
        cmd.constructor.name === 'DescribeDBInstancesCommand'
          ? {
              DBInstances: [
                { DBInstanceIdentifier: 'pg-1', Engine: 'postgres', DBInstanceStatus: 'available', TagList: cfnTag('ProjStagingdbt-postgresRds') },
                { DBInstanceIdentifier: 'pg-going', Engine: 'postgres', DBInstanceStatus: 'deleting', TagList: cfnTag('ProjStagingdbt-postgresRds') },
                { DBInstanceIdentifier: 'someone-elses', Engine: 'postgres', DBInstanceStatus: 'available', TagList: cfnTag('OtherStack') },
              ],
            }
          : { DBClusters: [{ DBClusterIdentifier: 'doc', Engine: 'docdb', Status: 'available', TagList: cfnTag('ProjStagingdbt-mongoDocDb') }] },
      ),
    };
    expect(await findSurvivingDatabases(['ProjStagingdbt-postgresRds', 'ProjStagingdbt-mongoDocDb'], rds as never)).toEqual([
      'postgres instance pg-1 (from ProjStagingdbt-postgresRds)',
      'docdb cluster doc (from ProjStagingdbt-mongoDocDb)',
    ]);
  });
});

describe('databasesWithoutProvenOwner', () => {
  it('flags only databases whose stack is neither planned nor tagged by apply', () => {
    const r = (stackName: string, resourceType: string, physicalResourceId: string) => ({ stackName, logicalId: 'L', resourceType, physicalResourceId });
    const retained = [
      r('ProjStagingdbt-postgresRds', 'AWS::RDS::DBInstance', 'planned-db'),
      r('TaggedOldStack', 'AWS::DocDB::DBCluster', 'tagged-db'),
      r('ProjStaginglegacyRds', 'AWS::RDS::DBInstance', 'name-matched-db'),
      r('ProjStaginglegacyRds', 'AWS::EC2::Instance', 'i-1'),
    ];
    const proven = new Set(['ProjStagingdbt-postgresRds', 'TaggedOldStack']);
    expect(databasesWithoutProvenOwner(retained, proven).map((x) => x.physicalResourceId)).toEqual(['name-matched-db']);
  });
});

