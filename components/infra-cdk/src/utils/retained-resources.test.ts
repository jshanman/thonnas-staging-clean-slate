import { describe, expect, it, jest } from '@jest/globals';
import type { CloudFormationClient } from '@aws-sdk/client-cloudformation';
import { findRetainedResources, formatRetainedResourcesWarning } from './retained-resources';

function fakeCfn(opts: {
  template?: Record<string, unknown>;
  resources?: Array<{ LogicalResourceId: string; PhysicalResourceId: string }>;
  getTemplateThrows?: boolean;
  describeThrows?: boolean;
}): CloudFormationClient {
  const send = jest.fn(async (cmd: unknown) => {
    const name = (cmd as { constructor: { name: string } }).constructor.name;
    if (name === 'GetTemplateCommand') {
      if (opts.getTemplateThrows) throw new Error('stack not found');
      return { TemplateBody: JSON.stringify(opts.template ?? {}) };
    }
    if (name === 'DescribeStackResourcesCommand') {
      if (opts.describeThrows) throw new Error('describe failed');
      return { StackResources: opts.resources ?? [] };
    }
    throw new Error(`unexpected ${name}`);
  });
  return { send } as unknown as CloudFormationClient;
}

describe('findRetainedResources', () => {
  it('returns resources with DeletionPolicy: Retain, with physical IDs attached', async () => {
    const cfn = fakeCfn({
      template: {
        Resources: {
          Postgres9DC8BB04: { Type: 'AWS::RDS::DBInstance', DeletionPolicy: 'Retain' },
          Transient: { Type: 'AWS::EC2::SecurityGroup' },
        },
      },
      resources: [
        { LogicalResourceId: 'Postgres9DC8BB04', PhysicalResourceId: 'my-postgres-instance' },
        { LogicalResourceId: 'Transient', PhysicalResourceId: 'sg-123' },
      ],
    });
    const result = await findRetainedResources('MyStack', 'us-east-1', cfn);
    expect(result).toEqual([
      {
        stackName: 'MyStack',
        logicalId: 'Postgres9DC8BB04',
        resourceType: 'AWS::RDS::DBInstance',
        physicalResourceId: 'my-postgres-instance',
      },
    ]);
  });

  it('also matches UpdateReplacePolicy: Retain', async () => {
    const cfn = fakeCfn({
      template: {
        Resources: {
          Fleet0: { Type: 'AWS::EC2::Instance', UpdateReplacePolicy: 'Retain' },
        },
      },
      resources: [{ LogicalResourceId: 'Fleet0', PhysicalResourceId: 'i-abc123' }],
    });
    const result = await findRetainedResources('MyStack', 'us-east-1', cfn);
    expect(result).toEqual([
      { stackName: 'MyStack', logicalId: 'Fleet0', resourceType: 'AWS::EC2::Instance', physicalResourceId: 'i-abc123' },
    ]);
  });

  it('returns empty when no resources are retained', async () => {
    const cfn = fakeCfn({ template: { Resources: { A: { Type: 'AWS::S3::Bucket' } } } });
    await expect(findRetainedResources('MyStack', 'us-east-1', cfn)).resolves.toEqual([]);
  });

  it('returns empty when the template cannot be fetched (e.g. stack already gone)', async () => {
    const cfn = fakeCfn({ getTemplateThrows: true });
    await expect(findRetainedResources('MyStack', 'us-east-1', cfn)).resolves.toEqual([]);
  });

  it('still reports logical id and type when physical IDs cannot be fetched', async () => {
    const cfn = fakeCfn({
      template: { Resources: { Postgres: { Type: 'AWS::RDS::DBInstance', DeletionPolicy: 'Retain' } } },
      describeThrows: true,
    });
    const result = await findRetainedResources('MyStack', 'us-east-1', cfn);
    expect(result).toEqual([
      { stackName: 'MyStack', logicalId: 'Postgres', resourceType: 'AWS::RDS::DBInstance', physicalResourceId: undefined },
    ]);
  });
});

describe('formatRetainedResourcesWarning', () => {
  it('returns no lines when nothing is retained', () => {
    expect(formatRetainedResourcesWarning([])).toEqual([]);
  });

  it('formats one summary line and one line per resource', () => {
    const lines = formatRetainedResourcesWarning([
      { stackName: 'MyStack', logicalId: 'Postgres', resourceType: 'AWS::RDS::DBInstance', physicalResourceId: 'my-db' },
    ]);
    expect(lines[0]).toMatch(/1 resource\(s\) with DeletionPolicy: Retain/);
    expect(lines[1]).toContain('MyStack / Postgres (AWS::RDS::DBInstance): my-db');
    expect(lines[lines.length - 1]).toMatch(/delete these manually/);
  });
});

