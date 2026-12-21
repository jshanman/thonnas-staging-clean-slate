import { describe, expect, it, jest } from '@jest/globals';
import { configSecretPrefixes, purgeLeftovers, type PurgeClients } from './purge-leftovers';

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

  it('never deletes databases or other retained types', async () => {
    const { clients } = makeClients();
    const result = await purgeLeftovers(
      { env: 'staging', retained: [{ stackName: 'S', logicalId: 'Db', resourceType: 'AWS::RDS::DBInstance', physicalResourceId: 'db-1' }], sweepConfigSecrets: true },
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

