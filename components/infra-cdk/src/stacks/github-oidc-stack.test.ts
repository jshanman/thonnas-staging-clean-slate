import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from '@jest/globals';
import { GithubOidcStack, defaultGithubSubjectFilters } from './github-oidc-stack';
import { pullRequestSubjectFilters } from '../identity/github-oidc-provider';

describe('GithubOidcStack', () => {
  it('creates an OIDC provider and a role trusted for this repo/env', () => {
    const app = new App();
    const stack = new GithubOidcStack(app, 'TestGithubOidc', {
      envName: 'beta',
      githubOrg: 'acme',
      githubRepo: 'thonnas-cli',
      audience: 'sts.amazonaws.com',
      subjectFilters: defaultGithubSubjectFilters('acme', 'thonnas-cli', 'beta'),
      env: { account: '111111111111', region: 'us-east-1' },
    });
    const template = Template.fromStack(stack);

    template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 1);
    template.hasResource('Custom::AWSCDKOpenIdConnectProvider', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: {
                'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              },
              StringLike: {
                'token.actions.githubusercontent.com:sub': [
                  'repo:acme/thonnas-cli:environment:beta',
                  'repo:acme/thonnas-cli:ref:refs/heads/beta',
                ],
              },
            },
          }),
        ]),
      }),
    });
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['secretsmanager:GetSecretValue']),
          }),
        ]),
      }),
    });
    expect(JSON.stringify(template.toJSON())).toContain('DeployRoleArn');
  });

  it('lets the deploy role delete only slugged release receipts of its own env', () => {
    const app = new App();
    const stack = new GithubOidcStack(app, 'TestGithubOidcReceipts', {
      envName: 'beta',
      githubOrg: 'acme',
      githubRepo: 'thonnas-cli',
      audience: 'sts.amazonaws.com',
      subjectFilters: defaultGithubSubjectFilters('acme', 'thonnas-cli', 'beta'),
      env: { account: '111111111111', region: 'us-east-1' },
    });
    const statements = Object.values(Template.fromStack(stack).findResources('AWS::IAM::Policy')).flatMap(
      (policy) => policy.Properties.PolicyDocument.Statement as Array<{ Sid?: string; Action: unknown; Resource: unknown }>,
    );
    const cleanup = statements.filter((statement) => statement.Sid === 'SluggedReleaseReceiptCleanup');
    expect(cleanup).toHaveLength(1);
    expect(cleanup[0].Action).toBe('ssm:DeleteParameters');
    // The segment after releases/ is the slug: an unslugged receipt (.../releases/{id}) has no further "/" and cannot match
    expect(JSON.stringify(cleanup[0].Resource)).toContain(':111111111111:parameter/thonnas/*/beta/releases/*/*');
    const deleters = statements.filter((statement) => JSON.stringify(statement.Action).includes('ssm:Delete'));
    expect(deleters).toHaveLength(1);
  });

  it('imports an existing provider when an ARN is supplied', () => {
    const app = new App();
    const stack = new GithubOidcStack(app, 'TestGithubOidcImport', {
      envName: 'beta',
      githubOrg: 'acme',
      githubRepo: 'thonnas-cli',
      audience: 'sts.amazonaws.com',
      subjectFilters: defaultGithubSubjectFilters('acme', 'thonnas-cli', 'beta'),
      existingProviderArn:
        'arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com',
      env: { account: '111111111111', region: 'us-east-1' },
    });
    const template = Template.fromStack(stack);
    template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
    template.resourceCountIs('AWS::IAM::Role', 1);
  });
});

describe('GithubOidcStack validate role (read-only, pull_request)', () => {
  const base = {
    envName: 'beta',
    githubOrg: 'acme',
    githubRepo: 'app',
    audience: 'sts.amazonaws.com',
    subjectFilters: defaultGithubSubjectFilters('acme', 'app', 'beta'),
    env: { account: '111111111111', region: 'us-east-2' },
  };

  it('creates no validate role unless asked', () => {
    const template = Template.fromStack(new GithubOidcStack(new App(), 'NoValidate', base));
    template.resourcePropertiesCountIs('AWS::IAM::Role', { Description: Match.stringLikeRegexp('Thonnas GitHub') }, 1);
    expect(JSON.stringify(template.toJSON())).not.toContain('ValidateRoleArn');
  });

  it('trusts only the pull_request subject and can only describe secrets under <project>/<env>/', () => {
    const stack = new GithubOidcStack(new App(), 'WithValidate', {
      ...base,
      validate: { subjectFilters: pullRequestSubjectFilters('acme', 'app'), secretsPrefix: 'my-project/beta' },
    });
    const template = Template.fromStack(stack);
    template.resourcePropertiesCountIs('AWS::IAM::Role', { Description: Match.stringLikeRegexp('Thonnas GitHub') }, 2);
    template.hasResourceProperties('AWS::IAM::Role', {
      Description: Match.stringLikeRegexp('read-only pre-merge'),
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Condition: Match.objectLike({
              StringLike: { 'token.actions.githubusercontent.com:sub': ['repo:acme/app:pull_request'] },
            }),
          }),
        ]),
      }),
    });
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as Array<{
      Properties: { PolicyDocument: { Statement: Array<{ Sid?: string; Action: string | string[]; Resource: unknown }> } };
    }>;
    const statements = policies.flatMap((policy) => policy.Properties.PolicyDocument.Statement);
    const describeStatement = statements.find((statement) => statement.Sid === 'DescribeEnvSecrets');
    // Metadata only: the role proves a secret exists but can never read its value, so a PR author cannot print secrets.
    expect(describeStatement?.Action).toBe('secretsmanager:DescribeSecret');
    expect(JSON.stringify(describeStatement?.Resource)).toContain(':secret:my-project/beta/*');
    expect(JSON.stringify(describeStatement?.Resource)).not.toContain('secret:*');
    // The validate role's own policy carries nothing but that one statement.
    const validatePolicy = policies.find((policy) =>
      policy.Properties.PolicyDocument.Statement.some((statement) => statement.Sid === 'DescribeEnvSecrets'),
    );
    expect(validatePolicy?.Properties.PolicyDocument.Statement).toHaveLength(1);
    const allValidateActions = JSON.stringify(validatePolicy?.Properties.PolicyDocument.Statement);
    for (const forbidden of ['GetSecretValue', 'ListSecrets', 'BatchGetSecretValue', '"*"']) {
      expect(allValidateActions).not.toContain(forbidden);
    }
    expect(JSON.stringify(template.toJSON())).toContain('ValidateRoleArn');
  });

  it('normalises the prefix so beta never matches beta2', () => {
    const stack = new GithubOidcStack(new App(), 'Prefix', {
      ...base,
      validate: { subjectFilters: pullRequestSubjectFilters('acme', 'app'), secretsPrefix: 'p/beta' },
    });
    expect(JSON.stringify(Template.fromStack(stack).toJSON())).toContain(':secret:p/beta/*');
  });

  it('uses numeric ids in the pull_request subject when known', () => {
    expect(pullRequestSubjectFilters('acme', 'app', { orgId: '1', repoId: '2' })).toEqual([
      'repo:acme@1/app@2:pull_request',
    ]);
  });
});


