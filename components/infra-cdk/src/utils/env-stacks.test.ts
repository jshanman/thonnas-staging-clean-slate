import { describe, expect, it, jest } from '@jest/globals';
import {
  deleteStacksInDependencyOrder,
  discoverEnvStacks,
  envStackIdentity,
  envStackTags,
  findSiblingDeploymentStacks,
  findStacksOwnedByAnother,
  formatStackMismatchWarning,
  isOwnStackName,
  liftTerminationProtection,
  type EnvStack,
  type EnvStackIdentity,
} from './env-stacks';

const identity: EnvStackIdentity = { project: 'Proj', env: 'staging', deploySlug: '', stackPrefixes: ['ProjStaging'] };
const tag = (Key: string, Value: string) => ({ Key, Value });
const stack = (name: string, over: Partial<EnvStack> = {}): EnvStack => ({
  name,
  status: 'CREATE_COMPLETE',
  terminationProtection: false,
  matchedBy: 'tag',
  exports: [],
  ...over,
});

describe('envStackTags', () => {
  it('always tags env, and project/slug only when set', () => {
    expect(envStackTags({ project: 'Proj', env: 'staging', deploySlug: 'feat1' })).toEqual({
      'thonnas:env': 'staging',
      'thonnas:project': 'Proj',
      'thonnas:deploy-slug': 'feat1',
    });
    expect(envStackTags({ project: '', env: 'staging', deploySlug: '' })).toEqual({ 'thonnas:env': 'staging' });
  });
});

describe('isOwnStackName', () => {
  it('accepts component and fixed stacks, rejects a slugged sibling and other projects', () => {
    expect(isOwnStackName('ProjStagingdba-clickhouseDbaFleet', ['ProjStaging'])).toBe(true);
    expect(isOwnStackName('ProjStagingNetworking', ['ProjStaging'])).toBe(true);
    expect(isOwnStackName('ProjStagingFeat1api-goService', ['ProjStaging'])).toBe(false);
    expect(isOwnStackName('OtherStagingapi-goService', ['ProjStaging'])).toBe(false);
    expect(isOwnStackName('ProjStaging', ['ProjStaging'])).toBe(false);
  });

  it('a slugged deploy claims only the fixed shared names under the env prefix, never the unslugged env\'s stacks', () => {
    const slugged = ['ProjStagingFeat1', 'ProjStaging'];
    expect(isOwnStackName('ProjStagingFeat1dbt-postgresRds', slugged)).toBe(true);
    expect(isOwnStackName('ProjStagingNetworking', slugged)).toBe(true);
    expect(isOwnStackName('ProjStagingdbt-postgresRds', slugged)).toBe(false);
  });
});

describe('discoverEnvStacks', () => {
  it('finds tagged and legacy name-matched stacks across pages, and never another env/slug', async () => {
    const pages = [
      {
        NextToken: 'p2',
        Stacks: [
          // Not produced by any current synth, but tagged by apply: must be found.
          { StackName: 'Renamed-Stack', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Proj')], EnableTerminationProtection: true, Outputs: [{ ExportName: 'E1' }, { OutputKey: 'NoExport' }] },
          // Same name prefix but tagged for a slugged sibling deploy: tags win, not ours.
          { StackName: 'ProjStagingapi-goService', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Proj'), tag('thonnas:deploy-slug', 'feat1')] },
          { StackName: 'CDKToolkit', StackStatus: 'CREATE_COMPLETE' },
        ],
      },
      {
        Stacks: [
          { StackName: 'ProjStagingdbt-postgresRds', StackStatus: 'UPDATE_COMPLETE' },
          { StackName: 'ProjStagingcache-redisRedis', StackStatus: 'DELETE_COMPLETE' },
          { StackName: 'ProjProdapi-goService', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'prod'), tag('thonnas:project', 'Proj')] },
        ],
      },
    ];
    const send = jest.fn(async () => pages.shift());
    const found = await discoverEnvStacks({ send } as never, identity);
    expect(found).toEqual([
      { name: 'Renamed-Stack', status: 'CREATE_COMPLETE', terminationProtection: true, matchedBy: 'tag', exports: ['E1'] },
      { name: 'ProjStagingdbt-postgresRds', status: 'UPDATE_COMPLETE', terminationProtection: false, matchedBy: 'prefix', exports: [] },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('formatStackMismatchWarning', () => {
  it('is silent with no drift and names every unknown stack otherwise', () => {
    expect(formatStackMismatchWarning([])).toEqual([]);
    const lines = formatStackMismatchWarning([stack('A'), stack('B', { matchedBy: 'prefix' })]);
    expect(lines[0]).toContain('2 stack(s)');
    expect(lines.join('\n')).toContain('A [CREATE_COMPLETE]');
    expect(lines.join('\n')).toContain('untagged');
  });
});

describe('liftTerminationProtection', () => {
  it('disables protection only where it is on, and says so', async () => {
    const send = jest.fn(async (_cmd: any) => ({}));
    const log = jest.fn();
    const lifted = await liftTerminationProtection([stack('A'), stack('Fleet', { terminationProtection: true })], { cfn: { send } as never, log });
    expect(lifted).toEqual(['Fleet']);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0][0] as any).input).toEqual({ StackName: 'Fleet', EnableTerminationProtection: false });
    expect(log.mock.calls[0][0]).toContain('termination protection');
  });
});

// Fake CloudFormation: exports stay "in use" until every importing stack has been deleted.
function fakeCfn(imports: Record<string, string[]>, opts: { failOnce?: string[]; alwaysFail?: string[] } = {}) {
  const deleted: string[] = [];
  const attempts: string[] = [];
  const failed = new Set<string>();
  const send = jest.fn(async (cmd: any) => {
    const name = cmd.constructor.name;
    if (name === 'ListImportsCommand') {
      const live = (imports[cmd.input.ExportName] ?? []).filter((s) => !deleted.includes(s));
      if (live.length === 0) throw new Error(`Export '${cmd.input.ExportName}' is not imported by any stack.`);
      return { Imports: live };
    }
    if (name === 'DeleteStackCommand') {
      attempts.push(cmd.input.StackName);
      return {};
    }
    if (name === 'DescribeStackEventsCommand') {
      return { StackEvents: [{ ResourceStatus: 'DELETE_FAILED', LogicalResourceId: 'Sg', ResourceStatusReason: 'has a dependent object' }] };
    }
    return {};
  });
  const waitStackDeleted = jest.fn(async (stackName: string) => {
    const first = !failed.has(stackName);
    if (opts.alwaysFail?.includes(stackName) || (opts.failOnce?.includes(stackName) && first)) {
      failed.add(stackName);
      throw new Error('DELETE_FAILED');
    }
    deleted.push(stackName);
  });
  return { clients: { cfn: { send } as never, waitStackDeleted }, deleted, attempts };
}

describe('deleteStacksInDependencyOrder', () => {
  it('deletes importers before the stack whose export they use', async () => {
    const { clients, deleted } = fakeCfn({ 'Wiring-ServiceSg': ['CacheToEcs', 'MqttToEcs'], 'Net-Vpc': ['Wiring'] });
    const result = await deleteStacksInDependencyOrder(
      [stack('Networking', { exports: ['Net-Vpc'] }), stack('Wiring', { exports: ['Wiring-ServiceSg'] }), stack('CacheToEcs'), stack('MqttToEcs')],
      clients,
    );
    expect(deleted).toEqual(['CacheToEcs', 'MqttToEcs', 'Wiring', 'Networking']);
    expect(result).toEqual({ deleted, deferred: [], failed: [] });
  });

  it('defers a stack still imported from outside the set instead of attempting it', async () => {
    const { clients, attempts } = fakeCfn({ 'Net-Vpc': ['SynthesizedService'] });
    const result = await deleteStacksInDependencyOrder([stack('Networking', { exports: ['Net-Vpc'] }), stack('Orphan')], clients);
    expect(attempts).toEqual(['Orphan']);
    expect(result.deleted).toEqual(['Orphan']);
    expect(result.deferred).toEqual([{ name: 'Networking', importers: ['SynthesizedService'] }]);
  });

  it('retries a failed stack once after the others, and reports the real reason if it still fails', async () => {
    const once = fakeCfn({}, { failOnce: ['Wiring'] });
    const ok = await deleteStacksInDependencyOrder([stack('Wiring'), stack('Service')], once.clients);
    expect(once.attempts).toEqual(['Wiring', 'Service', 'Wiring']);
    expect(ok).toEqual({ deleted: ['Service', 'Wiring'], deferred: [], failed: [] });

    const never = fakeCfn({}, { alwaysFail: ['Wiring'] });
    const bad = await deleteStacksInDependencyOrder([stack('Wiring')], never.clients);
    expect(never.attempts).toEqual(['Wiring', 'Wiring']);
    expect(bad.failed).toEqual([{ name: 'Wiring', reason: 'Sg: has a dependent object' }]);
  });
});

describe('envStackIdentity', () => {
  const profile = { projectKey: undefined, envKey: 'staging', deploySlug: undefined, stackPrefix: 'Staging', networkingStackPrefix: 'Staging', wiringStackPrefix: 'Staging', composeHostStackPrefix: 'Staging' } as never;

  it('uses the resolved project name even when stacks deploy unprefixed', () => {
    expect(envStackIdentity(profile, '@acme/shop')).toEqual({
      project: '@acme/shop',
      env: 'staging',
      deploySlug: '',
      stackPrefixes: ['Staging'],
      sharedStackNames: ['StagingNetworking', 'StagingWiring'],
    });
    expect(envStackIdentity(profile).project).toBe('');
  });
});

describe('findStacksOwnedByAnother', () => {
  it('flags a planned stack name tagged by another project, env or slug; not ours, untagged or unplanned ones', async () => {
    const mine = [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Proj')];
    const send = jest.fn(async () => ({
      Stacks: [
        { StackName: 'Stagingdbt-postgresRds', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'OtherProj')] },
        { StackName: 'StagingWiring', StackStatus: 'CREATE_COMPLETE', Tags: [...mine, tag('thonnas:deploy-slug', 'feat1')] },
        { StackName: 'StagingNetworking', StackStatus: 'CREATE_COMPLETE', Tags: mine },
        { StackName: 'Stagingapi-goService', StackStatus: 'CREATE_COMPLETE' },
        { StackName: 'NotPlanned', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'prod')] },
      ],
    }));
    const planned = new Set(['Stagingdbt-postgresRds', 'StagingWiring', 'StagingNetworking', 'Stagingapi-goService']);
    expect(await findStacksOwnedByAnother({ send } as never, { ...identity, stackPrefixes: ['Staging'] }, planned)).toEqual([
      { name: 'Stagingdbt-postgresRds', owner: 'project=OtherProj env=staging slug=(none)' },
      { name: 'StagingWiring', owner: 'project=Proj env=staging slug=feat1' },
    ]);
  });
});

describe('shared env-scoped stacks', () => {
  it('treats Networking/Wiring as ours whichever slug applied last, but never another project or env', async () => {
    const id: EnvStackIdentity = { project: 'Proj', env: 'staging', deploySlug: 'feat1', stackPrefixes: ['ProjStagingFeat1', 'ProjStaging'], sharedStackNames: ['ProjStagingNetworking', 'ProjStagingWiring'] };
    const stacks = [
      { StackName: 'ProjStagingNetworking', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Proj')] },
      { StackName: 'ProjStagingWiring', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Other')] },
      { StackName: 'ProjStagingdbt-postgresRds', StackStatus: 'CREATE_COMPLETE', Tags: [tag('thonnas:env', 'staging'), tag('thonnas:project', 'Proj')] },
    ];
    const send = jest.fn(async () => ({ Stacks: stacks }));
    expect((await discoverEnvStacks({ send } as never, id)).map((s) => s.name)).toEqual(['ProjStagingNetworking']);
    const foreign = await findStacksOwnedByAnother({ send } as never, id, new Set(stacks.map((s) => s.StackName)));
    expect(foreign.map((f) => f.name)).toEqual(['ProjStagingWiring', 'ProjStagingdbt-postgresRds']);
  });
});

describe('deleteStacksInDependencyOrder: shared stacks last', () => {
  it('holds Wiring/Networking back until every tenant stack is gone, even with no export between them', async () => {
    const order: string[] = [];
    const cfn = {
      send: jest.fn(async (command: { constructor: { name: string }; input: { StackName?: string } }) => {
        if (command.constructor.name === 'DeleteStackCommand') order.push(command.input.StackName ?? '');
        return { Imports: [] };
      }),
    };
    const stack = (name: string): EnvStack => ({ name, status: 'CREATE_COMPLETE', terminationProtection: false, matchedBy: 'tag', exports: [] });
    const result = await deleteStacksInDependencyOrder(
      [stack('PWiring'), stack('PNetworking'), stack('Papi-goService')],
      { cfn: cfn as never, waitStackDeleted: async () => undefined },
      { last: ['PNetworking', 'PWiring'] },
    );
    expect(order[0]).toBe('Papi-goService');
    expect(result.deleted.sort()).toEqual(['PNetworking', 'PWiring', 'Papi-goService']);
  });
});

describe('findSiblingDeploymentStacks', () => {
  it('finds live stacks of other slugs of the same project+env, and nothing else', async () => {
    const id: EnvStackIdentity = { project: 'Proj', env: 'staging', deploySlug: 'feat1', stackPrefixes: ['ProjStagingFeat1', 'ProjStaging'], sharedStackNames: ['ProjStagingNetworking', 'ProjStagingWiring'] };
    const t = (project: string, env: string, slug?: string) => [tag('thonnas:env', env), tag('thonnas:project', project), ...(slug ? [tag('thonnas:deploy-slug', slug)] : [])];
    const stacks = [
      { StackName: 'ProjStagingNetworking', StackStatus: 'CREATE_COMPLETE', Tags: t('Proj', 'staging') },
      { StackName: 'ProjStagingReleaseRunner', StackStatus: 'CREATE_COMPLETE', Tags: t('Proj', 'staging') },
      { StackName: 'ProjStagingFeat2api-goService', StackStatus: 'CREATE_COMPLETE', Tags: t('Proj', 'staging', 'feat2') },
      { StackName: 'ProjStagingFeat1api-goService', StackStatus: 'CREATE_COMPLETE', Tags: t('Proj', 'staging', 'feat1') },
      { StackName: 'ProjProductionapi-goService', StackStatus: 'CREATE_COMPLETE', Tags: t('Proj', 'production') },
      { StackName: 'OtherStagingapi-goService', StackStatus: 'CREATE_COMPLETE', Tags: t('Other', 'staging') },
      { StackName: 'ProjStagingGone', StackStatus: 'DELETE_COMPLETE', Tags: t('Proj', 'staging') },
      { StackName: 'ProjStagingUntagged', StackStatus: 'CREATE_COMPLETE', Tags: [] },
    ];
    const send = jest.fn(async () => ({ Stacks: stacks }));
    expect(await findSiblingDeploymentStacks({ send } as never, id)).toEqual(['ProjStagingReleaseRunner', 'ProjStagingFeat2api-goService']);
  });
});

