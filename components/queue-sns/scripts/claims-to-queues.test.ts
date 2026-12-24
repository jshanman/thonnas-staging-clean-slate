import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  claimsToQueuePlan,
  envCode,
  renderDlqName,
  renderQueueName,
  renderTopicName,
  sanitizeBusProjectName,
} from './claims-to-queues.ts';

describe('claimsToQueuePlan', () => {
  it('emits one queue per consumerId with eventType filter', () => {
    const plan = claimsToQueuePlan({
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
    assert.equal(plan.length, 1);
    assert.equal(plan[0].consumerId, 'tm-user-entitlements');
    assert.equal(plan[0].queueNameTemplate, '{project}-{env}-thonnas-{consumerId}');
    assert.deepEqual(plan[0].filterPolicy.eventType, [
      'commerce.entitlement.granted',
      'commerce.entitlement.revoked',
    ]);
  });

  it('does not create a queue for publishes-only claims', () => {
    const plan = claimsToQueuePlan({ publishes: ['user.registered'] });
    assert.deepEqual(plan, []);
  });

  it('renders topic, queue, and DLQ names from env code + optional project', () => {
    assert.equal(envCode('development'), 'dv');
    assert.equal(envCode('local'), 'dv');
    assert.equal(envCode('staging'), 'st');
    assert.equal(envCode('production'), 'pd');
    assert.equal(envCode('prod'), 'pd');
    assert.equal(envCode('beta'), 'bt');
    assert.equal(envCode('qa-1'), 'qa');
    assert.equal(sanitizeBusProjectName('@thonnas/My App'), 'my-app');
    assert.equal(renderTopicName('beta'), 'bt-thonnas-events');
    assert.equal(renderTopicName('staging', 'feat001stg'), 'feat001stg-st-thonnas-events');
    assert.equal(renderQueueName('beta', 'tm-user-entitlements'), 'bt-thonnas-tm-user-entitlements');
    assert.equal(
      renderQueueName('production', 'tm-ecommerce-guest-claim', 'feat001stg'),
      'feat001stg-pd-thonnas-tm-ecommerce-guest-claim',
    );
    assert.equal(renderDlqName('beta', 'tm-user-entitlements'), 'bt-thonnas-tm-user-entitlements-dlq');
    assert.equal(
      renderDlqName('staging', 'tm-user-entitlements', 'feat001stg').length <= 80,
      true,
    );
  });
});

