import { describe, expect, it } from '@jest/globals';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildEnvProfile } from '../cdk/env-profiles';
import { NetworkingStack } from './networking-stack';
import { ComposeHostStack, buildComposeHostUserData } from './compose-host-stack';
import { ResolvedCloudComponent } from '../types';

const env = { account: '123456789012', region: 'us-east-1' };

const fixtureComposeHost = (): ResolvedCloudComponent => ({
  id: 'beta-fixture-api',
  component: 'fixture-api',
  env: 'beta',
  strategy: 'compose-host',
  construct: 'ComposeHostEc2',
  scope: 'service',
  requires: [],
  metadata: {
    compose: {
      gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
      branch: 'main',
      composeFile: 'docker-compose.yml',
      workingDirectory: '/opt/thonnas-app',
      publishedServices: [],
    },
  },
});

describe('ComposeHostStack', () => {
  it('sets a CreationPolicy resource signal on the instance so infra apply waits for readiness', () => {
    const app = new App();
    const profile = buildEnvProfile('beta', []);
    const networking = new NetworkingStack(app, 'NetCompose', { env, profile, maxAzs: 2 });
    const stack = new ComposeHostStack(app, 'Compose', {
      env,
      profile,
      networking,
      component: fixtureComposeHost(),
      config: {
        gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
        branch: 'main',
        composeFile: 'docker-compose.yml',
        workingDirectory: '/opt/thonnas-app',
        publishedServices: [],
      },
    });
    const template = Template.fromStack(stack);
    const instances = template.findResources('AWS::EC2::Instance');
    const [instance] = Object.values(instances) as Array<{ CreationPolicy?: unknown }>;
    expect(instance.CreationPolicy).toEqual({
      ResourceSignal: { Count: 1, Timeout: 'PT15M' },
    });
  });

  it('grants the instance role permission to signal this stack and read its own tags', () => {
    const app = new App();
    const profile = buildEnvProfile('beta', []);
    const networking = new NetworkingStack(app, 'NetComposePerm', { env, profile, maxAzs: 2 });
    const stack = new ComposeHostStack(app, 'ComposePerm', {
      env,
      profile,
      networking,
      component: fixtureComposeHost(),
      config: {
        gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
        branch: 'main',
        composeFile: 'docker-compose.yml',
        workingDirectory: '/opt/thonnas-app',
        publishedServices: [],
      },
    });
    const blob = JSON.stringify(Template.fromStack(stack).toJSON());
    expect(blob).toMatch(/cloudformation:SignalResource/);
    expect(blob).toMatch(/ec2:DescribeTags/);
  });
});

describe('buildComposeHostUserData readiness signal', () => {
  it('reports SUCCESS or FAILURE via a trap so a stuck/failed boot does not hang infra apply forever', () => {
    const commands = buildComposeHostUserData({
      workingDirectory: '/opt/thonnas-app',
      gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
      composeFile: 'docker-compose.yml',
      tag: 'main',
      envFileLines: ['THONNAS_ENV=beta'],
      gitPasswordSecretName: 'infra-cdk/beta/GIT_CLONE_PASSWORD',
      thonnasEnv: 'beta',
      region: 'us-east-1',
    });
    const script = commands.join('\n');
    expect(script).toMatch(/trap on_exit EXIT/);
    expect(script).toMatch(/signal_cfn SUCCESS/);
    expect(script).toMatch(/signal_cfn FAILURE/);
    expect(script).toMatch(/aws cloudformation signal-resource/);
    expect(script).toMatch(/aws:cloudformation:logical-id/);
    // @intent Never hang on an unreachable IMDS endpoint (e.g. in a non-EC2 sandbox)
    expect(script).toMatch(/curl -s --max-time 3 -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http:\/\/169\.254\.169\.254\/latest\/api\/token/);
    // @intent IMDSv2 can be account-default even when the CDK construct doesn't request it; a
    // token-less v1-style call then gets a silent empty 401, not a hang or visible error.
    expect(script).toMatch(/-H "X-aws-ec2-metadata-token: \$IMDS_TOKEN"/);
    // @intent CloudFormation's own ec2:CreateTags call for aws:cloudformation:* tags is not
    // ordered against user-data start, so a bare single lookup can race and find nothing yet --
    // resolve_cfn_tag must retry, not just try once and give up.
    expect(script).toMatch(/resolve_cfn_tag\(\) \{/);
    expect(script).toMatch(/while \[ "\$attempt" -lt 10 \]/);
  });
});

describe('git clone credential of a slugged deployment', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { resolveGitPasswordFallbackSecretId } = require('./compose-host-stack') as typeof import('./compose-host-stack');
  const base = {
    workingDirectory: '/opt/thonnas-app',
    gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
    composeFile: 'docker-compose.yml',
    tag: 'main',
    envFileLines: ['THONNAS_ENV=beta'],
    thonnasEnv: 'beta',
    region: 'us-east-1',
  };
  const single = '  GIT_PASSWORD=$(aws secretsmanager get-secret-value --secret-id "$GIT_SECRET_NAME" --query SecretString --output text)';

  it('falls back to the env secret only for a slugged default name', () => {
    expect(resolveGitPasswordFallbackSecretId(undefined, { projectKey: 'proj', envKey: 'staging', deploySlug: 'feat1' })).toBe(
      'proj/staging/infra-cdk/GIT_CLONE_PASSWORD',
    );
    expect(resolveGitPasswordFallbackSecretId(undefined, { projectKey: 'proj', envKey: 'staging' })).toBeUndefined();
    expect(resolveGitPasswordFallbackSecretId(undefined, { projectKey: 'proj', envKey: 'staging', deploySlug: ' ' })).toBeUndefined();
    expect(resolveGitPasswordFallbackSecretId('team/custom/GIT_PAT', { projectKey: 'proj', envKey: 'staging', deploySlug: 'feat1' })).toBeUndefined();
  });

  it('user data tries the slug secret first, then the env secret', () => {
    const commands = buildComposeHostUserData({
      ...base,
      gitPasswordSecretName: 'proj/staging/feat1/infra-cdk/GIT_CLONE_PASSWORD',
      gitPasswordFallbackSecretName: 'proj/staging/infra-cdk/GIT_CLONE_PASSWORD',
    });
    const first = commands.findIndex((c) => c.includes('GIT_SECRET_NAME=proj/staging/feat1/infra-cdk/GIT_CLONE_PASSWORD'));
    const second = commands.findIndex((c) => c.includes('GIT_SECRET_NAME=proj/staging/infra-cdk/GIT_CLONE_PASSWORD'));
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(commands.some((c) => c.includes('2>/dev/null || true'))).toBe(true);
  });

  it('user data without a fallback is unchanged: one lookup, no fallback lines', () => {
    const commands = buildComposeHostUserData({ ...base, gitPasswordSecretName: 'proj/staging/infra-cdk/GIT_CLONE_PASSWORD' });
    expect(commands).toContain(single);
    expect(commands.filter((c) => c.includes('get-secret-value'))).toHaveLength(1);
    expect(commands.join('\n')).not.toContain('using the env secret');
  });
});

describe('resolveGitPasswordSecretId', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { resolveGitPasswordSecretId } = require('./compose-host-stack') as typeof import('./compose-host-stack');

  it('namespaces the default by project, env and deploy slug like other secrets', () => {
    expect(resolveGitPasswordSecretId(undefined, { projectKey: 'Proj', envKey: 'staging' })).toBe(
      'proj/staging/infra-cdk/GIT_CLONE_PASSWORD',
    );
    expect(resolveGitPasswordSecretId('GIT_CLONE_PASSWORD', { projectKey: 'proj', envKey: 'staging', deploySlug: 'feat1' })).toBe(
      'proj/staging/feat1/infra-cdk/GIT_CLONE_PASSWORD',
    );
  });

  it('keeps an explicit path-style name as given', () => {
    expect(resolveGitPasswordSecretId('team/custom/GIT_PAT', { projectKey: 'proj', envKey: 'staging' })).toBe('team/custom/GIT_PAT');
  });
});

describe('ComposeHostStack HTTPS', () => {
  const synth = (config: Partial<{ hostedZoneId: string; hostedZoneName: string; certificateArn: string }>) => {
    const app = new App();
    const profile = buildEnvProfile('beta', []);
    const networking = new NetworkingStack(app, 'NetTls', { env, profile, maxAzs: 2 });
    const stack = new ComposeHostStack(app, 'ComposeTls', {
      env,
      profile,
      networking,
      component: fixtureComposeHost(),
      config: {
        gitRepositoryUrl: 'https://example.invalid/acme/thonnas-project.git',
        branch: 'main',
        composeFile: 'docker-compose.yml',
        workingDirectory: '/opt/thonnas-app',
        publishedServices: [{ name: 'api', hostname: 'beta.api.example.test', protocol: 'https', port: 443 }],
        ...config,
      },
    });
    return Template.fromStack(stack);
  };
  const zone = { hostedZoneId: 'Z000000000', hostedZoneName: 'example.test' };

  it('issues a DNS-validated certificate naming every published host when no ARN is given', () => {
    const template = synth(zone);
    template.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'example.test',
      SubjectAlternativeNames: ['beta.api.example.test'],
      ValidationMethod: 'DNS',
    });
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::Listener', 2);
  });

  it('uses a given certificate ARN and creates none', () => {
    const template = synth({ ...zone, certificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/abc' });
    template.resourceCountIs('AWS::CertificateManager::Certificate', 0);
    template.resourceCountIs('AWS::ElasticLoadBalancingV2::Listener', 2);
  });

  it('serves plain HTTP when there is neither a zone nor an ARN', () => {
    synth({}).resourceCountIs('AWS::ElasticLoadBalancingV2::LoadBalancer', 0);
  });
});

