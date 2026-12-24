import { describe, expect, it } from '@jest/globals';
import { buildCdkCommandArgs, CDK_DEPLOY_CONCURRENCY } from './cdk-command-args';

describe('buildCdkCommandArgs', () => {
  const base = {
    appArg: 'node app.js',
    projectRootForContext: 'C:/code/proj',
    outDir: 'C:/code/proj/cdk.out',
    extraArgs: [],
  };

  it('adds --concurrency for deploy', () => {
    const args = buildCdkCommandArgs({ ...base, command: 'deploy' });
    expect(args).toEqual(
      expect.arrayContaining(['--concurrency', String(CDK_DEPLOY_CONCURRENCY)]),
    );
  });

  it('never adds --concurrency for destroy -- a real teardown hit ECS ClusterContainsServicesException when the shared Wiring stack was torn down concurrently with its dependent ECS service stacks', () => {
    const args = buildCdkCommandArgs({ ...base, command: 'destroy' });
    expect(args).not.toContain('--concurrency');
  });

  it('targets specific stacks when deployStackNames is given, else --all', () => {
    const targeted = buildCdkCommandArgs({ ...base, command: 'deploy', deployStackNames: ['StackA', 'StackB'] });
    expect(targeted.slice(0, 3)).toEqual(['deploy', 'StackA', 'StackB']);

    const all = buildCdkCommandArgs({ ...base, command: 'deploy' });
    expect(all.slice(0, 2)).toEqual(['deploy', '--all']);
  });

  it('filters a redundant --all out of extraArgs', () => {
    const args = buildCdkCommandArgs({ ...base, command: 'deploy', extraArgs: ['--all', '--force'] });
    expect(args.filter((a) => a === '--all')).toHaveLength(1);
    expect(args).toContain('--force');
  });

  it('passes stack tags on deploy only, so destroy can find every stack apply created', () => {
    const stackTags = { 'thonnas:env': 'staging', 'thonnas:project': 'Proj' };
    const deploy = buildCdkCommandArgs({ ...base, command: 'deploy', stackTags });
    expect(deploy.join(' ')).toContain('--context ThonnasStackTags=thonnas:env=staging,thonnas:project=Proj');
    expect(deploy).not.toContain('--tags');
    expect(buildCdkCommandArgs({ ...base, command: 'destroy', stackTags }).join(' ')).not.toContain('ThonnasStackTags');
  });
});

