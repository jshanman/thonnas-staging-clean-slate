import { describe, expect, it } from '@jest/globals';
import { describeFailure, fallbackFailureMessage, parseDeployFailures } from './failure-parser';

// Captured from the earlier hands-on run: the RDS stack failing on the emulator (known gap, US-6).
const RDS_OUTPUT = [
  'XRds: deploying... [1/1]',
  'XRds | 0/6 | 8:00:01 PM | CREATE_IN_PROGRESS   | AWS::CloudFormation::Stack | XRds',
  'XRds | CREATE_FAILED | AWS::RDS::DBInstance | Db (Db5D02A0A9) Resource handler returned message: "The parameter MasterUserPassword is not a valid password because it is longer than 128 characters." (RequestToken: ecb818d1-65ad-1caa-2c1b-7b2deae03d7b, HandlerErrorCode: InvalidRequest)',
  '',
  ' ❌  XRds failed to deploy',
].join('\n');

describe('parseDeployFailures', () => {
  it('extracts stack, resource type, logical id and message from a CREATE_FAILED line', () => {
    const [failure] = parseDeployFailures(RDS_OUTPUT);
    expect(failure.stack).toBe('XRds');
    expect(failure.status).toBe('CREATE_FAILED');
    expect(failure.resourceType).toBe('AWS::RDS::DBInstance');
    expect(failure.logicalId).toBe('Db');
    expect(failure.message).toContain('MasterUserPassword is not a valid password');
  });

  it('handles a timestamp column and UPDATE_FAILED', () => {
    const out = '12:01:01 PM | UPDATE_FAILED | AWS::EC2::VPC | Vpc (VpcB2A) Something broke';
    const [failure] = parseDeployFailures(out);
    expect(failure.status).toBe('UPDATE_FAILED');
    expect(failure.resourceType).toBe('AWS::EC2::VPC');
    expect(failure.logicalId).toBe('Vpc');
  });

  it('returns each failing resource once and ignores in-progress lines', () => {
    const twice = `${RDS_OUTPUT}\n${RDS_OUTPUT}`;
    expect(parseDeployFailures(twice)).toHaveLength(1);
    expect(parseDeployFailures('XRds | 1/6 | CREATE_IN_PROGRESS | AWS::RDS::DBInstance | Db')).toEqual([]);
  });
});

describe('describeFailure and fallbackFailureMessage', () => {
  it('renders stack / type / id: message', () => {
    const [failure] = parseDeployFailures(RDS_OUTPUT);
    expect(describeFailure(failure)).toMatch(/^XRds \/ AWS::RDS::DBInstance \/ Db: Resource handler returned message/);
  });

  it('falls back to the last line mentioning a failure, or the last line', () => {
    expect(fallbackFailureMessage('step one\nERROR: boom\nstep three')).toBe('ERROR: boom');
    expect(fallbackFailureMessage('only line')).toBe('only line');
    expect(fallbackFailureMessage('')).toBe('deploy failed with no output');
  });
});

