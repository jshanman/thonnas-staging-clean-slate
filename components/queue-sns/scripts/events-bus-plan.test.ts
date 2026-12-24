import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildEventsBusPlan, collectQueuePlansFromProject, resolveBusProjectName } from './events-bus-plan.ts';
import { applyEventsBusPlan, type BusApplier } from './provision-bus.ts';

function writeClaim(root: string, rel: string, body: unknown): void {
  const filePath = path.join(root, rel);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

describe('buildEventsBusPlan', () => {
  const prevProject = process.env.THONNAS_PROJECT_NAME;

  const restoreProjectEnv = (): void => {
    if (prevProject === undefined) delete process.env.THONNAS_PROJECT_NAME;
    else process.env.THONNAS_PROJECT_NAME = prevProject;
  };

  it('aggregates claims into topic, queues, and DLQs', () => {
    delete process.env.THONNAS_PROJECT_NAME;
    const root = mkdtempSync(path.join(tmpdir(), 'events-bus-plan-'));
    try {
      writeClaim(root, 'components/tm-user/thonnas-events.json', {
        publishes: ['user.registered'],
        subscribes: [
          {
            consumerId: 'tm-user-entitlements',
            events: ['commerce.entitlement.granted', 'commerce.entitlement.revoked'],
            filter: {
              eventType: ['commerce.entitlement.granted', 'commerce.entitlement.revoked'],
            },
          },
        ],
      });
      writeClaim(root, 'components/api-medusa/src/modules/tm-ecommerce/thonnas-events.json', {
        publishes: ['commerce.entitlement.granted'],
        subscribes: [
          {
            consumerId: 'tm-ecommerce-guest-claim',
            events: ['user.registered'],
            filter: { eventType: ['user.registered'] },
          },
        ],
      });
      const plan = buildEventsBusPlan({
        env: 'development',
        region: 'us-east-1',
        accountId: '000000000000',
        endpoint: 'http://infra-localstack:4566',
        projectRoot: root,
      });
      assert.equal(plan.topicName, 'dv-thonnas-events');
      assert.equal(plan.topicArn, 'arn:aws:sns:us-east-1:000000000000:dv-thonnas-events');
      assert.equal(plan.queues.length, 2);
      const entitlements = plan.queues.find((q) => q.consumerId === 'tm-user-entitlements');
      assert.ok(entitlements);
      assert.equal(entitlements.queueName, 'dv-thonnas-tm-user-entitlements');
      assert.equal(entitlements.dlqName, 'dv-thonnas-tm-user-entitlements-dlq');
      assert.equal(
        entitlements.queueUrl,
        'http://infra-localstack:4566/000000000000/dv-thonnas-tm-user-entitlements',
      );
      assert.deepEqual(entitlements.filterPolicy.eventType, [
        'commerce.entitlement.granted',
        'commerce.entitlement.revoked',
      ]);
    } finally {
      restoreProjectEnv();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prefixes a sanitized project from thonnas-package.json when env is unset', () => {
    delete process.env.THONNAS_PROJECT_NAME;
    const root = mkdtempSync(path.join(tmpdir(), 'events-bus-proj-'));
    try {
      writeFileSync(
        path.join(root, 'thonnas-package.json'),
        JSON.stringify({ name: '@thonnas/Feat001 STG', thonnas: { package_type: 'project' } }),
      );
      writeClaim(root, 'thonnas-events.json', {
        subscribes: [{ consumerId: 'tm-user-entitlements', events: ['commerce.entitlement.granted'] }],
      });
      assert.equal(resolveBusProjectName(root), '@thonnas/Feat001 STG');
      const plan = buildEventsBusPlan({ env: 'staging', projectRoot: root, accountId: '000000000000' });
      assert.equal(plan.topicName, 'feat001-stg-st-thonnas-events');
      assert.equal(plan.queues[0]?.queueName, 'feat001-stg-st-thonnas-tm-user-entitlements');
    } finally {
      restoreProjectEnv();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('lets THONNAS_PROJECT_NAME win over the package name', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'events-bus-envproj-'));
    try {
      writeFileSync(path.join(root, 'thonnas-package.json'), JSON.stringify({ name: 'from-package' }));
      process.env.THONNAS_PROJECT_NAME = 'from-env';
      const plan = buildEventsBusPlan({
        env: 'production',
        projectRoot: root,
        accountId: '1',
      });
      assert.equal(plan.topicName, 'from-env-pd-thonnas-events');
    } finally {
      restoreProjectEnv();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('throws on duplicate consumerId across files', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'events-bus-dup-'));
    try {
      writeClaim(root, 'a/thonnas-events.json', {
        subscribes: [{ consumerId: 'same', events: ['user.registered'] }],
      });
      writeClaim(root, 'b/thonnas-events.json', {
        subscribes: [{ consumerId: 'same', events: ['user.registered'] }],
      });
      assert.throws(() => collectQueuePlansFromProject(root), /Duplicate consumerId/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('applyEventsBusPlan', () => {
  it('is idempotent: second apply reuses topic and queues', async () => {
    const topics = new Map<string, number>();
    const queues = new Map<string, { queueUrl: string; queueArn: string; attrs: Record<string, string> }>();
    const subscriptions: Array<{ topicArn: string; queueArn: string; filterPolicy: Record<string, string[]> }> = [];
    const applier: BusApplier = {
      async createTopic(name) {
        topics.set(name, (topics.get(name) ?? 0) + 1);
        return { topicArn: `arn:aws:sns:us-east-1:000000000000:${name}` };
      },
      async ensureQueue(name, attributes) {
        const existing = queues.get(name);
        if (existing) {
          existing.attrs = { ...existing.attrs, ...attributes };
          return existing;
        }
        const created = {
          queueUrl: `http://local/000000000000/${name}`,
          queueArn: `arn:aws:sqs:us-east-1:000000000000:${name}`,
          attrs: { ...attributes },
        };
        queues.set(name, created);
        return created;
      },
      async setQueueAttributes(queueUrl, attributes) {
        const found = [...queues.values()].find((q) => q.queueUrl === queueUrl);
        if (found) found.attrs = { ...found.attrs, ...attributes };
      },
      async subscribe(input) {
        const dup = subscriptions.find((s) => s.queueArn === input.queueArn);
        if (!dup) subscriptions.push(input);
      },
    };
    const root = mkdtempSync(path.join(tmpdir(), 'events-bus-apply-'));
    try {
      delete process.env.THONNAS_PROJECT_NAME;
      writeClaim(root, 'thonnas-events.json', {
        subscribes: [
          {
            consumerId: 'tm-user-entitlements',
            events: ['commerce.entitlement.granted'],
            filter: { eventType: ['commerce.entitlement.granted'] },
          },
        ],
      });
      const plan = buildEventsBusPlan({
        env: 'development',
        projectRoot: root,
      });
      const first = await applyEventsBusPlan(plan, applier);
      const second = await applyEventsBusPlan(plan, applier);
      assert.equal(first.topicArn, second.topicArn);
      assert.equal(topics.get('dv-thonnas-events'), 2);
      assert.equal(queues.size, 2);
      assert.equal(subscriptions.length, 1);
      const main = queues.get('dv-thonnas-tm-user-entitlements');
      assert.ok(main?.attrs.RedrivePolicy?.includes('dlq'));
      assert.ok(main?.attrs.Policy?.includes('sns.amazonaws.com'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

