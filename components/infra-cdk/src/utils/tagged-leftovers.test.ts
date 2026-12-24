import { describe, expect, it, jest } from '@jest/globals';
import { findTaggedLeftovers, formatLeftoverReport, purgeTaggedLeftovers, type PurgeClients } from './purge-leftovers';

const id = { project: 'proj', env: 'staging', deploySlug: 'feat1' };
const own = { 'thonnas:project': 'proj', 'thonnas:env': 'staging', 'thonnas:deploy-slug': 'feat1' };

function clients(opts: {
  groups: Record<string, Record<string, string>>;
  repos: Record<string, Record<string, string>>;
  managed?: string[];
  volumes?: Record<string, Record<string, string>>;
}) {
  const deleted: string[] = [];
  const logs = {
    send: jest.fn(async (cmd: any) => {
      const n = cmd.constructor.name;
      if (n === 'DescribeLogGroupsCommand') {
        return { logGroups: Object.keys(opts.groups).filter((g) => g.startsWith(cmd.input.logGroupNamePrefix)).map((g) => ({ logGroupName: g, arn: `arn:logs:${g}:*` })) };
      }
      if (n === 'ListTagsForResourceCommand') return { tags: opts.groups[cmd.input.resourceArn.replace('arn:logs:', '')] };
      if (n === 'DeleteLogGroupCommand') deleted.push(cmd.input.logGroupName);
      return {};
    }),
  };
  const ecr = {
    send: jest.fn(async (cmd: any) => {
      const n = cmd.constructor.name;
      if (n === 'DescribeRepositoriesCommand') return { repositories: Object.keys(opts.repos).map((r) => ({ repositoryName: r, repositoryArn: `arn:ecr:${r}` })) };
      if (n === 'ListTagsForResourceCommand') {
        return { tags: Object.entries(opts.repos[cmd.input.resourceArn.replace('arn:ecr:', '')]).map(([Key, Value]) => ({ Key, Value })) };
      }
      if (n === 'DeleteRepositoryCommand') deleted.push(cmd.input.repositoryName);
      return {};
    }),
  };
  const cfn = {
    send: jest.fn(async (cmd: any) => {
      const physical = cmd.input.PhysicalResourceId as string;
      if (opts.managed?.includes(physical)) return { StackResources: [{ PhysicalResourceId: physical, ResourceStatus: 'CREATE_COMPLETE' }] };
      throw new Error(`Stack for ${physical} does not exist`);
    }),
  };
  const ec2 = {
    send: jest.fn(async (cmd: any) => {
      if (cmd.constructor.name === 'DescribeVolumesCommand') {
        return { Volumes: Object.entries(opts.volumes ?? {}).map(([VolumeId, t]) => ({ VolumeId, Tags: Object.entries(t).map(([Key, Value]) => ({ Key, Value })) })) };
      }
      if (cmd.constructor.name === 'DeleteVolumeCommand') deleted.push(cmd.input.VolumeId);
      return {};
    }),
  };
  return { deleted, clients: { ec2, secrets: { send: jest.fn() }, logs, ecr, cfn } as unknown as PurgeClients };
}

describe('findTaggedLeftovers', () => {
  it('claims only what carries this exact project, env and deploy slug and no live stack manages', async () => {
    const c = clients({
      groups: {
        '/thonnas/ProjStagingFeat1/api': own,
        '/thonnas/ProjStagingFeat1/live': own,
        '/thonnas/ProjStagingFeat1/base': { ...own, 'thonnas:deploy-slug': '' },
        '/thonnas/ProjStagingFeat1/other-project': { ...own, 'thonnas:project': 'other' },
        '/thonnas/ProjStagingFeat1/untagged': {},
        '/thonnas/ProjStaging/api': own,
      },
      repos: {
        'proj/staging-feat1-api': own,
        'proj/staging-feat1-other-env': { ...own, 'thonnas:env': 'beta' },
        'proj/staging-api': own,
        'unrelated/repo': own,
      },
      managed: ['/thonnas/ProjStagingFeat1/live', 'vol-live'],
      volumes: { 'vol-own': own, 'vol-live': own, 'vol-base': { ...own, 'thonnas:deploy-slug': '' } },
    });
    const found = await findTaggedLeftovers(id, { logGroupPrefix: '/thonnas/ProjStagingFeat1/', ecrRepositoryPrefix: 'proj/staging-feat1-' }, c.clients);
    expect(found.logGroups).toEqual(['/thonnas/ProjStagingFeat1/api']);
    expect(found.ecrRepositories).toEqual(['proj/staging-feat1-api']);
    expect(found.untagged).toEqual(['log group /thonnas/ProjStagingFeat1/untagged']);
    expect(found.volumes).toEqual(['vol-own']);

    const result = await purgeTaggedLeftovers(found, c.clients);
    expect(c.deleted.sort()).toEqual(['/thonnas/ProjStagingFeat1/api', 'proj/staging-feat1-api', 'vol-own']);
    expect(result.skipped.join()).toContain('untagged');
  });

  it('does not let the unslugged env claim a slug\'s leftovers', async () => {
    const c = clients({ groups: {}, repos: { 'proj/staging-feat1-api': own, 'proj/staging-api': { 'thonnas:project': 'proj', 'thonnas:env': 'staging' } } });
    const found = await findTaggedLeftovers({ ...id, deploySlug: '' }, { ecrRepositoryPrefix: 'proj/staging-' }, c.clients);
    expect(found.ecrRepositories).toEqual(['proj/staging-api']);
  });
});

describe('formatLeftoverReport', () => {
  const base = { secrets: ['proj/production/api/config'], logGroups: ['/thonnas/ProjProduction/api'], ecrRepositories: ['proj/production-api'], untagged: [], region: 'us-east-1' };

  it('points at --purge where it is allowed', () => {
    expect(formatLeftoverReport({ ...base, canPurge: true }).join('\n')).toContain('--purge to delete them');
  });

  it('gives the exact commands for production', () => {
    const text = formatLeftoverReport({ ...base, canPurge: false }).join('\n');
    expect(text).toContain('aws secretsmanager delete-secret --region us-east-1 --secret-id "proj/production/api/config"');
    expect(text).toContain('aws logs delete-log-group');
    expect(text).toContain('aws ecr delete-repository');
  });

  it('says nothing when nothing is left', () => {
    expect(formatLeftoverReport({ secrets: [], logGroups: [], ecrRepositories: [], untagged: [], region: 'r', canPurge: true })).toEqual([]);
  });
});

