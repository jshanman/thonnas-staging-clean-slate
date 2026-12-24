import { describe, expect, it } from '@jest/globals';
import { findOrphanEcrRepositories, orphanEcrRepoContext } from './orphan-ecr-repos';
import { owningStackName, type AwsCliRunner } from './cfn-ownership';

const cliError = (stderr: string) => Object.assign(new Error('Command failed'), { stderr });

describe('findOrphanEcrRepositories', () => {
  const run: AwsCliRunner = async (args) => {
    if (args[0] === 'ecr') {
      const name = args[args.indexOf('--repository-names') + 1];
      if (name === 'p/staging-missing') throw cliError('RepositoryNotFoundException');
      return JSON.stringify(name);
    }
    const id = args[args.indexOf('--physical-resource-id') + 1];
    if (id === 'p/staging-owned') return JSON.stringify(['SomeStack', 'CREATE_COMPLETE']);
    if (id === 'p/staging-rolledback') return JSON.stringify(['SomeStack', 'DELETE_SKIPPED']);
    if (id === 'p/staging-unknown') throw cliError('AccessDenied');
    throw cliError(`Stack for ${id} does not exist`);
  };

  it('returns existing repositories that no live stack manages', async () => {
    await expect(
      findOrphanEcrRepositories('us-east-1', ['p/staging-owned', 'p/staging-left', 'p/staging-rolledback', 'p/staging-missing', 'p/staging-unknown'], run),
    ).resolves.toEqual(['p/staging-left', 'p/staging-rolledback']);
  });

  it('maps orphans to CDK context keys', () => {
    expect(orphanEcrRepoContext(['p/staging-left'])).toEqual({ 'ThonnasEcrRepoOrphan:p/staging-left': 'true' });
  });
});

describe('owningStackName after a rollback', () => {
  it('treats a resource its stack skipped on delete as unowned', async () => {
    await expect(owningStackName('x', 'us-east-1', async () => JSON.stringify(['S', 'DELETE_SKIPPED']))).resolves.toBeNull();
    await expect(owningStackName('x', 'us-east-1', async () => JSON.stringify(['S', 'UPDATE_COMPLETE']))).resolves.toBe('S');
  });
});

