import { describe, expect, it } from '@jest/globals';
import { EmulatorConfigError } from './emulator-config';
import { APPLY_STRATEGIES_VARIABLE, DEFAULT_APPLY_STRATEGIES, planStartHook } from './start-hook';

const ROOT = '/project';
const base = {
  env: 'development',
  processEnv: {},
  projectRoot: ROOT,
  fileExists: () => false,
};

describe('planStartHook (the apply step of `thonnas start`)', () => {
  it('does nothing when no emulator is selected (apply would otherwise target real AWS)', () => {
    const plan = planStartHook(base);
    expect(plan.run).toBe(false);
    expect(plan.args).toEqual([]);
    expect(plan.reason).toMatch(/not the selected emulator/);
  });

  it('does nothing when infra-localstack is selected', () => {
    expect(planStartHook({ ...base, processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' } }).run).toBe(false);
  });

  it('does nothing outside development, even with the emulator selected', () => {
    const plan = planStartHook({ ...base, env: 'beta', processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } });
    expect(plan.run).toBe(false);
    expect(plan.reason).toMatch(/not development/);
  });

  it('applies the default strategy when the emulator is selected by the environment variable', () => {
    const plan = planStartHook({ ...base, processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } });
    expect(plan.run).toBe(true);
    expect(plan.strategies).toBe(DEFAULT_APPLY_STRATEGIES);
    expect(plan.args).toEqual(['apply', '--env', 'development', '--project-root', ROOT, '--strategies', 'comms.events.pub-sub.sns']);
  });

  it('applies when project/config.json selects the emulator', () => {
    const plan = planStartHook({ ...base, projectConfig: { development: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } } });
    expect(plan.run).toBe(true);
  });

  it('applies when INFRA_CDK_TARGET=aws-emulator is set explicitly', () => {
    expect(planStartHook({ ...base, processEnv: { INFRA_CDK_TARGET: 'aws-emulator' } }).run).toBe(true);
  });

  it('takes the strategies from the setting', () => {
    const plan = planStartHook({
      ...base,
      processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator', [APPLY_STRATEGIES_VARIABLE]: ' comms.events.pub-sub.sns,infra.storage ' },
    });
    expect(plan.strategies).toBe('comms.events.pub-sub.sns,infra.storage');
    expect(plan.args[plan.args.length - 1]).toBe('comms.events.pub-sub.sns,infra.storage');
  });

  it('points the child at the emulator endpoint.env when it exists and the caller did not set one', () => {
    const plan = planStartHook({ ...base, processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' }, fileExists: () => true });
    expect(plan.env.INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE).toMatch(/components[\\/]infra-aws-emulator[\\/]generated[\\/]runtime[\\/]endpoint\.env$/);
    const explicit = planStartHook({
      ...base,
      processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator', INFRA_AWS_EMULATOR_ENDPOINT_ENV_FILE: '/mine/endpoint.env' },
      fileExists: () => true,
    });
    expect(explicit.env).toEqual({});
  });

  it('does not change the environment it was given', () => {
    const processEnv: Record<string, string | undefined> = { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' };
    planStartHook({ ...base, processEnv });
    expect(processEnv.INFRA_CDK_TARGET).toBeUndefined();
  });

  it('rejects an unrecognised selection with the same message as the rest of infra-cdk', () => {
    expect(() => planStartHook({ ...base, processEnv: { INFRA_CDK_AWS_EMULATOR: 'moto' } })).toThrow(EmulatorConfigError);
  });
});

