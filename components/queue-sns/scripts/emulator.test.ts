// @intent FEAT-001: emulator selection, endpoint resolution, 501 handling and the verify-only provisioning check
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  EMULATOR_CONTAINER_ENDPOINT,
  LOCALSTACK_CONTAINER_ENDPOINT,
  explainAwsError,
  isVerifyOnly,
  isEmulatorSelected,
  resolveContainerEndpoint,
  selectedEmulator,
  usesEmulatorCredentials,
  verifyEventsBusPlan,
} from './emulator.ts';
import { buildEventsBusPlan, queueUrlMapFromPlan } from './events-bus-plan.ts';

const config = (text: string) => (file: string) => {
  if (/[\\/]project[\\/]config\.json$/.test(file)) return text;
  throw new Error(`ENOENT ${file}`);
};
const noConfig = () => {
  throw new Error('ENOENT');
};

describe('selectedEmulator', () => {
  it('defaults to infra-localstack', () => {
    assert.strictEqual(selectedEmulator('/p', {}, noConfig), 'infra-localstack');
  });
  it('reads the environment variable first, then the development section, then default', () => {
    assert.strictEqual(selectedEmulator('/p', { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' }, noConfig), 'infra-aws-emulator');
    const both = config('{"default":{"INFRA_CDK_AWS_EMULATOR":"infra-localstack"},"development":{"INFRA_CDK_AWS_EMULATOR":"infra-aws-emulator"}}');
    assert.strictEqual(selectedEmulator('/p', {}, both), 'infra-aws-emulator');
    assert.strictEqual(selectedEmulator('/p', {}, config('{"default":{"INFRA_CDK_AWS_EMULATOR":"infra-aws-emulator"}}')), 'infra-aws-emulator');
    assert.strictEqual(selectedEmulator('/p', { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' }, both), 'infra-localstack');
  });
  it('ignores empty values and an unreadable config', () => {
    assert.strictEqual(selectedEmulator('/p', { INFRA_CDK_AWS_EMULATOR: '  ' }, config('not json')), 'infra-localstack');
    assert.strictEqual(isEmulatorSelected('/p', {}, noConfig), false);
  });
});

describe('resolveContainerEndpoint', () => {
  it('is unchanged for LocalStack: INFRA_LOCALSTACK_ENDPOINT, then AWS_ENDPOINT_URL, then the LocalStack default', () => {
    assert.strictEqual(resolveContainerEndpoint('/p', {}, noConfig), LOCALSTACK_CONTAINER_ENDPOINT);
    assert.strictEqual(resolveContainerEndpoint('/p', { AWS_ENDPOINT_URL: 'http://x:1' }, noConfig), 'http://x:1');
    assert.strictEqual(resolveContainerEndpoint('/p', { AWS_ENDPOINT_URL: 'http://x:1', INFRA_LOCALSTACK_ENDPOINT: 'http://y:2' }, noConfig), 'http://y:2');
  });
  it('is the emulator proxy when the emulator is selected, ignoring a stale LocalStack default', () => {
    const env = { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator', INFRA_LOCALSTACK_ENDPOINT: 'http://infra-localstack:4566' };
    assert.strictEqual(resolveContainerEndpoint('/p', env, noConfig), EMULATOR_CONTAINER_ENDPOINT);
    assert.strictEqual(resolveContainerEndpoint('/p', { ...env, INFRA_AWS_EMULATOR_ENDPOINT: 'https://other:9297' }, noConfig), 'https://other:9297');
  });
});

describe('exported values follow the selected emulator (AC-4.3, AC-7.2)', () => {
  const withClaim = (run: (root: string) => void): void => {
    const root = mkdtempSync(path.join(tmpdir(), 'queue-sns-emulator-'));
    try {
      const claim = path.join(root, 'components/tm-user/thonnas-events.json');
      mkdirSync(path.dirname(claim), { recursive: true });
      writeFileSync(
        claim,
        JSON.stringify({ subscribes: [{ consumerId: 'tm-user-entitlements', events: ['a.b'], filter: { eventType: ['a.b'] } }] }),
        'utf8',
      );
      run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const urls = (root: string, endpoint: string): string[] =>
    Object.values(
      queueUrlMapFromPlan(
        buildEventsBusPlan({ env: 'development', region: 'us-east-1', accountId: '000000000000', endpoint, projectRoot: root, projectName: 'demo' }),
      ),
    );

  it('queue URLs use the endpoint that was resolved: the emulator proxy, or LocalStack as before', () => {
    withClaim((root) => {
      assert.deepStrictEqual(urls(root, EMULATOR_CONTAINER_ENDPOINT), ['https://infra-aws-emulator:9297/000000000000/demo-dv-thonnas-tm-user-entitlements']);
      assert.deepStrictEqual(urls(root, LOCALSTACK_CONTAINER_ENDPOINT), ['http://infra-localstack:4566/000000000000/demo-dv-thonnas-tm-user-entitlements']);
    });
  });
});

describe('usesEmulatorCredentials', () => {
  it('is true only when the compose service passed a credentials file', () => {
    assert.strictEqual(usesEmulatorCredentials({ AWS_SHARED_CREDENTIALS_FILE: '/workspace/x/emulator_credentials' }), true);
    assert.strictEqual(usesEmulatorCredentials({ AWS_SHARED_CREDENTIALS_FILE: '' }), false);
    assert.strictEqual(usesEmulatorCredentials({}), false);
  });
});

describe('explainAwsError (AC-4.4)', () => {
  it('turns an HTTP 501 into a clear not-implemented error naming the operation and the endpoint', () => {
    const error = Object.assign(new Error('operation not supported'), { name: 'UnknownError', $metadata: { httpStatusCode: 501 } });
    const out = explainAwsError(error, 'SNS SetSubscriptionAttributes', 'https://infra-aws-emulator:9297');
    assert.match(out.message, /SNS SetSubscriptionAttributes is not implemented by the emulator at https:\/\/infra-aws-emulator:9297 \(HTTP 501\)/);
  });
  it('explains an access denial with the credentials hint', () => {
    const error = Object.assign(new Error('Sign the request with the emulator credentials'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });
    assert.match(explainAwsError(error, 'SQS GetQueueUrl', 'https://e:1').message, /denied by the emulator.*generated credentials file/);
  });
  it('keeps other errors visible with their name', () => {
    assert.match(explainAwsError(new Error('boom'), 'op', undefined).message, /op failed at AWS \(Error\): boom/);
  });
});

describe('verifyEventsBusPlan (apply created the resources; provisioning only checks, AC-5.4)', () => {
  const plan = {
    topicArn: 'arn:aws:sns:us-east-1:000000000000:demo-dv-thonnas-events',
    queues: [
      { queueName: 'demo-dv-thonnas-a', dlqName: 'demo-dv-thonnas-a-dlq' },
      { queueName: 'demo-dv-thonnas-b', dlqName: 'demo-dv-thonnas-b-dlq' },
    ],
  };
  const verifier = (existing: string[]) => ({
    topicExists: async (arn: string) => existing.includes(arn),
    queueExists: async (name: string) => existing.includes(name),
  });

  it('reports everything found when apply created it all, and creates nothing', async () => {
    const all = [plan.topicArn, 'demo-dv-thonnas-a', 'demo-dv-thonnas-a-dlq', 'demo-dv-thonnas-b', 'demo-dv-thonnas-b-dlq'];
    const result = await verifyEventsBusPlan(plan, verifier(all));
    assert.deepStrictEqual(result.missing, []);
    assert.strictEqual(result.found.length, 5);
  });

  it('names each missing resource', async () => {
    const result = await verifyEventsBusPlan(plan, verifier([plan.topicArn, 'demo-dv-thonnas-a', 'demo-dv-thonnas-b']));
    assert.deepStrictEqual(result.missing, ['queue demo-dv-thonnas-a-dlq', 'queue demo-dv-thonnas-b-dlq']);
  });

  it('names a missing topic', async () => {
    const result = await verifyEventsBusPlan(plan, verifier([]));
    assert.ok(result.missing[0].startsWith('topic arn:aws:sns'));
    assert.strictEqual(result.missing.length, 5);
  });
});

describe('isVerifyOnly', () => {
  it('is an explicit mode, not inferred from a credentials file', () => {
    assert.strictEqual(isVerifyOnly({ QUEUE_SNS_MODE: 'verify' }), true);
    assert.strictEqual(isVerifyOnly({ QUEUE_SNS_MODE: ' Verify ' }), true);
    assert.strictEqual(isVerifyOnly({ QUEUE_SNS_MODE: '' }), false);
    assert.strictEqual(isVerifyOnly({}), false);
    assert.strictEqual(isVerifyOnly({ AWS_SHARED_CREDENTIALS_FILE: '/home/dev/.aws/credentials' }), false);
  });
});

