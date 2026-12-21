import { describe, expect, it } from '@jest/globals';
import { Template } from 'aws-cdk-lib/assertions';
import { FAMILY_NAMES, getFamily, listFamilies, type FamilyContext, type FamilySpec } from './families';

const context: FamilyContext = {
  region: 'us-east-1',
  rootDomain: 'example.com',
  hostedZoneId: 'ZEMULATORTEST',
  certificateArn: 'arn:aws:acm:us-east-1:000000000000:certificate/11111111-1111-1111-1111-111111111111',
  certificateStatus: 'ISSUED',
  suffix: 'test',
};

const synthesizedTypes = (family: FamilySpec): Set<string> => {
  const types = new Set<string>();
  for (const stack of family.build(context).synth().stacks) {
    const resources = (stack.template.Resources ?? {}) as Record<string, { Type: string }>;
    for (const resource of Object.values(resources)) types.add(resource.Type);
  }
  return types;
};

describe('emulator deploy-matrix families', () => {
  it('registers every family once; ecs-alb-dns and compose-host are the ones not attempted by default (rds is attempted since its emulator workaround)', () => {
    expect(listFamilies().map((f) => f.name)).toEqual([...FAMILY_NAMES]);
    expect(listFamilies().filter((f) => !f.attemptedByDefault).map((f) => f.name)).toEqual(['ecs-alb-dns', 'compose-host']);
    expect(getFamily('rds').attemptedByDefault).toBe(true);
    expect(getFamily('rds').optInFlag).toBeUndefined();
    expect(getFamily('ecs-alb-dns').optInFlag).toBe('--include-known-gaps');
    expect(getFamily('ecs-alb-dns').notAttemptedReason).toContain('evaluateTargetHealth');
    expect(getFamily('compose-host').optInFlag).toBe('--include-known-gaps');
    expect(getFamily('compose-host').notAttemptedReason).toContain('BlockDeviceMappings');
    expect(() => getFamily('secrets')).toThrow(/Unknown family "secrets"/);
  });

  it('uses unique stack ids across families so sequential deploys never collide', () => {
    const ids = listFamilies().flatMap((f) => f.stackIds);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const family of listFamilies()) {
    it(`"${family.name}" synthesizes exactly its declared stacks, including every required resource type`, () => {
      const assembly = family.build(context).synth();
      expect(assembly.stacks.map((s) => s.stackName).sort()).toEqual([...family.stackIds].sort());
      for (const stack of assembly.stacks) {
        expect(stack.environment.account).toBe('000000000000');
        expect(stack.environment.region).toBe('us-east-1');
      }
      const types = synthesizedTypes(family);
      const missing = family.requiredResourceTypes.filter((type) => !types.has(type));
      expect(missing).toEqual([]);
    });
  }

  it('without an issued certificate the website family would skip CloudFront, which the required types catch', () => {
    const family = getFamily('website');
    const app = family.build({ ...context, certificateArn: undefined, certificateStatus: undefined });
    const types = new Set<string>();
    for (const stack of app.synth().stacks) {
      for (const resource of Object.values((stack.template.Resources ?? {}) as Record<string, { Type: string }>)) types.add(resource.Type);
    }
    expect(types.has('AWS::CloudFront::Distribution')).toBe(false);
    expect(family.requiredResourceTypes).toContain('AWS::CloudFront::Distribution');
  });

  it('docdb and redis create the Secrets Manager secrets the matrix confirms', () => {
    for (const name of ['docdb', 'redis'] as const) {
      const family = getFamily(name);
      expect(family.createsSecrets).toBe(true);
      expect(family.requiredResourceTypes).toContain('AWS::SecretsManager::Secret');
      const secretCount = family
        .build(context)
        .synth()
        .stacks.reduce((sum, stack) => sum + Object.keys(Template.fromJSON(stack.template).findResources('AWS::SecretsManager::Secret')).length, 0);
      expect(secretCount).toBeGreaterThan(0);
    }
  });

  it('the website family consumes the pre-supplied hosted zone (no DUMMY zone id) and certificate context', () => {
    const assembly = getFamily('website').build(context).synth();
    const json = JSON.stringify(Template.fromJSON(assembly.stacks[0].template).toJSON());
    expect(json).toContain('ZEMULATORTEST');
    expect(json).not.toContain('DUMMY');
  });

  it('ecs-alb has no DNS alias; ecs-alb-dns adds the Route 53 record', () => {
    expect(synthesizedTypes(getFamily('ecs-alb')).has('AWS::Route53::RecordSet')).toBe(false);
    expect(synthesizedTypes(getFamily('ecs-alb-dns')).has('AWS::Route53::RecordSet')).toBe(true);
  });

  it('prerequisites are declared where hosted-zone lookups and the ALB certificate are used', () => {
    expect(getFamily('network').needs).toEqual([]);
    expect(getFamily('events').needs).toEqual([]);
    expect(getFamily('website').needs).toEqual(['hostedZone', 'certificate']);
    expect(getFamily('ecs-alb').needs).toEqual(['certificate']);
    expect(getFamily('ecs-alb-dns').needs).toEqual(['hostedZone', 'certificate']);
  });
});

