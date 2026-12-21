/**
 * FEAT-010 phase 3 (AC-12.2): the template analysis behind the conformance checks.
 *
 * @usecase Project@1.0.0
 * @action run_conformance
 */

import { disallowedActions, disallowedResources, leftoverPolicies, parseTemplate } from '../beacon-template';

const withActions = (...actions: string[]) =>
  parseTemplate(JSON.stringify({ Resources: { Role: { Type: 'AWS::IAM::Role', Properties: { Policies: [{ PolicyDocument: { Statement: [{ Effect: 'Allow', Action: actions, Resource: { 'Fn::GetAtt': ['X', 'Arn'] } }] } }] } } } }));
const withStatement = (statement: Record<string, unknown>, role: Record<string, unknown> = {}) =>
  parseTemplate(JSON.stringify({ Resources: { Role: { Type: 'AWS::IAM::Role', Properties: { ...role, Policies: [{ PolicyDocument: { Statement: [statement] } }] } } } }));

describe('beacon template analysis', () => {
  it('accepts the read-only actions a beacon needs', () => {
    expect(disallowedActions(withActions('cloudformation:DescribeStacks', 'ssm:GetParameter', 's3:GetObject', 'logs:PutLogEvents', 'lambda:InvokeFunction'))).toEqual([]);
  });

  it.each(['cloudformation:ListStacks', 'cloudformation:GetTemplate', 'ssm:GetParameters', 's3:ListBucket', 'logs:CreateLogGroup'])('rejects %s (narrower than a family of read calls)', (action) => {
    expect(disallowedActions(withActions(action))).toHaveLength(1);
  });

  it('rejects an allow on resource "*", NotAction, NotResource and attached managed policies', () => {
    expect(disallowedActions(withStatement({ Effect: 'Allow', Action: 'ssm:GetParameter', Resource: '*' }))).toEqual(['Role: a statement allows resource "*"']);
    expect(disallowedActions(withStatement({ Effect: 'Allow', Action: ['ssm:GetParameter'], Resource: ['arn:x', '*'] }))).toHaveLength(1);
    expect(disallowedActions(withStatement({ Effect: 'Allow', NotAction: 'iam:*', Resource: 'arn:x' }))).toEqual(['Role: a statement uses NotAction or NotResource']);
    expect(disallowedActions(withStatement({ Effect: 'Allow', Action: 'ssm:GetParameter', NotResource: 'arn:x' }))).toEqual(['Role: a statement uses NotAction or NotResource']);
    expect(disallowedActions(withStatement({ Effect: 'Allow', Action: 'ssm:GetParameter', Resource: 'arn:x' }, { ManagedPolicyArns: ['arn:aws:iam::aws:policy/AdministratorAccess'] }))).toEqual([
      'Role: managed policies are attached (they are not inspected)',
    ]);
  });

  it.each(['*', 's3:*', 'cloudformation:DeleteStack', 'cloudformation:CreateStack', 'ssm:PutParameter', 's3:PutObject', 'iam:PassRole', 'ec2:DescribeInstances', 'lambda:*'])(
    'rejects %s',
    (action) => {
      expect(disallowedActions(withActions(action))).toHaveLength(1);
    },
  );

  it('ignores trust policies and Deny statements', () => {
    const t = parseTemplate(
      JSON.stringify({
        Resources: {
          Role: { Type: 'AWS::IAM::Role', Properties: { AssumeRolePolicyDocument: { Statement: [{ Effect: 'Allow', Action: 'sts:AssumeRole' }] }, Policies: [{ PolicyDocument: { Statement: [{ Effect: 'Deny', Action: '*' }] } }] } },
        },
      }),
    );
    expect(disallowedActions(t)).toEqual([]);
  });

  it('reads a standalone policy resource too', () => {
    const t = parseTemplate(JSON.stringify({ Resources: { P: { Type: 'AWS::IAM::Policy', Properties: { PolicyDocument: { Statement: { Effect: 'Allow', Action: 'ssm:PutParameter' } } } } } }));
    expect(disallowedActions(t)).toEqual(['P: ssm:PutParameter']);
  });

  it('flags resource types outside the allowlist', () => {
    const t = parseTemplate(JSON.stringify({ Resources: { A: { Type: 'AWS::Lambda::Function' }, B: { Type: 'AWS::EC2::NatGateway' }, C: { Type: 'AWS::EC2::VPCEndpoint' } } }));
    expect(disallowedResources(t)).toEqual(['B (AWS::EC2::NatGateway)', 'C (AWS::EC2::VPCEndpoint)']);
  });

  it('flags Retain and Snapshot policies', () => {
    const t = parseTemplate(JSON.stringify({ Resources: { A: { Type: 'AWS::S3::Bucket', DeletionPolicy: 'Retain' }, B: { Type: 'AWS::S3::Bucket', UpdateReplacePolicy: 'Snapshot' }, C: { Type: 'AWS::S3::Bucket', DeletionPolicy: 'Delete' } } }));
    expect(leftoverPolicies(t)).toEqual(['A DeletionPolicy=Retain', 'B UpdateReplacePolicy=Snapshot']);
  });

  it('refuses a document without Resources', () => {
    expect(() => parseTemplate('{}')).toThrow(/Resources/);
    expect(() => parseTemplate('nope')).toThrow();
  });
});

