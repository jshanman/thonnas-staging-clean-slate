import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readTmEventsSnsConfig, resolveLiveQueueUrl, resolveQueueUrl, resolveTopicArn } from './config.js';

describe('resolveTopicArn', () => {
  it('keeps an explicit ARN', () => {
    assert.equal(
      resolveTopicArn({ topicArn: 'arn:aws:sns:us-east-1:1:custom' }),
      'arn:aws:sns:us-east-1:1:custom',
    );
  });

  it('derives the LocalStack development topic when only an endpoint is set', () => {
    assert.equal(
      resolveTopicArn({ endpoint: 'http://infra-localstack:4566' }),
      'arn:aws:sns:us-east-1:000000000000:dv-thonnas-events',
    );
  });
});

describe('readTmEventsSnsConfig', () => {
  it('ignores blank TM_EVENTS_SNS_TOPIC_ARN and uses QUEUE_SNS_TOPIC_ARN', () => {
    const config = readTmEventsSnsConfig({
      get: (key) =>
        ({
          TM_EVENTS_SNS_TOPIC_ARN: '',
          QUEUE_SNS_TOPIC_ARN: 'arn:aws:sns:us-east-1:000000000000:development-thonnas-events',
        })[key],
    });
    assert.equal(config.topicArn, 'arn:aws:sns:us-east-1:000000000000:development-thonnas-events');
  });

  it('derives the topic when both ARN keys are blank and LocalStack endpoint is set', () => {
    const config = readTmEventsSnsConfig({
      get: (key) =>
        ({
          TM_EVENTS_SNS_TOPIC_ARN: '',
          QUEUE_SNS_TOPIC_ARN: '   ',
          INFRA_LOCALSTACK_ENDPOINT: 'http://infra-localstack:4566',
          THONNAS_ENV: 'development',
        })[key],
    });
    assert.equal(config.topicArn, 'arn:aws:sns:us-east-1:000000000000:dv-thonnas-events');
  });

  it('drops a LocalStack endpoint when the topic ARN is a deployed AWS account', () => {
    const config = readTmEventsSnsConfig({
      get: (key) =>
        ({
          QUEUE_SNS_TOPIC_ARN: 'arn:aws:sns:us-east-1:550536272394:staging-thonnas-events',
          TM_EVENTS_SNS_ENDPOINT: 'http://infra-localstack:4566',
          INFRA_LOCALSTACK_ENDPOINT: 'http://infra-localstack:4566',
        })[key],
    });
    assert.equal(config.topicArn, 'arn:aws:sns:us-east-1:550536272394:staging-thonnas-events');
    assert.equal(config.endpoint, undefined);
  });
});

describe('resolveQueueUrl', () => {
  it('derives a real SQS URL from the topic ARN account id when no map entry or endpoint exists', () => {
    const url = resolveQueueUrl({
      region: 'us-east-1',
      topicArn: 'arn:aws:sns:us-east-1:550536272394:staging-thonnas-events',
      consumerId: 'tm-ecommerce-guest-claim',
      envName: 'staging',
    });
    assert.equal(
      url,
      'https://sqs.us-east-1.amazonaws.com/550536272394/st-thonnas-tm-ecommerce-guest-claim',
    );
  });

  it('throws instead of returning a bare queue name when no account id is derivable', () => {
    assert.throws(
      () =>
        resolveQueueUrl({
          region: 'us-east-1',
          topicArn: '',
          consumerId: 'tm-ecommerce-guest-claim',
          envName: 'staging',
        }),
      /Cannot resolve SQS queue URL/,
    );
  });
});

describe('resolveLiveQueueUrl', () => {
  it('ignores a frozen constructor URL once env can derive the LocalStack map', () => {
    const url = resolveLiveQueueUrl(
      {
        region: 'us-east-1',
        topicArn: 'arn:aws:sns:us-east-1:000000000000:development-thonnas-events',
        consumerId: 'tm-ecommerce-guest-claim',
        queueUrl: 'development-thonnas-tm-ecommerce-guest-claim',
      },
      {
        get: (key) =>
          ({
            INFRA_LOCALSTACK_ENDPOINT: 'http://infra-localstack:4566',
            QUEUE_SNS_QUEUE_URL_MAP:
              '{"tm-ecommerce-guest-claim":"http://infra-localstack:4566/000000000000/development-thonnas-tm-ecommerce-guest-claim"}',
            TM_EVENTS_SNS_CONSUMER_ID: 'tm-ecommerce-guest-claim',
          })[key],
      },
    );
    assert.equal(
      url,
      'http://infra-localstack:4566/000000000000/development-thonnas-tm-ecommerce-guest-claim',
    );
  });
});

