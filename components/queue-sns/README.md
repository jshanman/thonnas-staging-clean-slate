# queue-sns Component

SNS + SQS broker for Thonnas domain events. This component owns the topic/bus and IAM/export surface, not domain event names. Feature modules never import AWS SDKs.

**Component Key:** queue-sns  
**Component Type:** queue  
**Classification:** open-source

## Features

- One SNS topic / event bus (`QUEUE_SNS_TOPIC_ARN`)
- One SQS queue per `thonnas-events.json` `consumerId`
- SNS filter policies from claimed event types (`eventType` required; `aggregateId` optional)
- Prefixed exports (`QUEUE_SNS_*`)
- Contributes LocalStack services `sns,sqs` (container owned by `@thonnas/infra-localstack`)
- Depends on **infra-localstack**, not infra-cdk

## Claims → queues

`scripts/events-bus-plan.ts` aggregates every installed slice `thonnas-events.json`:

- Topic: `{project}-{envCode}-thonnas-events` (export `QUEUE_SNS_TOPIC_ARN`; `envCode` is `dv`/`st`/`pd`/`bt`)
- Queue: `{project}-{envCode}-thonnas-{consumerId}`
- Dead-letter queue: `{project}-{envCode}-thonnas-{consumerId}-dlq` (`maxReceiveCount` 5)
- `{project}` is `THONNAS_PROJECT_NAME` or root `thonnas-package.json` `name`, SNS/SQS-sanitized. Omitted when unset.
- Subscription filter: message attributes `eventType` (required), `aggregateId` (optional)
- Raw message delivery so SQS bodies are catalog envelopes

**Development and beta:** `docker-compose.override.yml` runs oneshot `queue-sns` against the in-cluster `@thonnas/infra-localstack` container after it is healthy (`thonnas start`). `start.beta.sh` merges the `infra-localstack`/`queue-sns` override files even though other components' dev-only overrides are excluded on beta, so beta gets the same LocalStack-backed SNS/SQS emulation as local dev rather than real AWS.

**Staging / prod:** `infra-cdk` strategy `comms.events.pub-sub.sns` synthesizes the same plan against real SNS/SQS (compose-host EC2 gets SNS publish + SQS consume on the instance role).

```ts
import { claimsToQueuePlan } from './scripts/claims-to-queues.ts';
import { buildEventsBusPlan } from './scripts/events-bus-plan.ts';
```

## With the AWS Emulator selected

A project uses one local AWS emulator (`INFRA_CDK_AWS_EMULATOR`, default `infra-localstack`). With `infra-aws-emulator` selected:

- infra-cdk's `thonnas start` step applies the events stack (`--strategies comms.events.pub-sub.sns`), which creates the same topic, queues, DLQs and subscriptions this component plans; the `queue-sns` compose service then only **checks that they exist** and names any that is missing (it creates nothing).
- The service uses the emulator's generated credentials file and the proxy CA (infra-docker writes their paths into `generated/.env.emulator`; the repository is mounted at `/workspace`). With LocalStack it keeps `test/test` and plain http.
- The exported `QUEUE_SNS_TOPIC_ARN`, `QUEUE_SNS_REGION` and `QUEUE_SNS_QUEUE_URL_MAP` use `https://infra-aws-emulator:9297` and account `000000000000`; with LocalStack they are unchanged. The emulator reports real-AWS-style queue URLs itself, so consumers must use the exported map.
- infra-docker rewrites this component's `docker-compose.override.yml` (the `infra-localstack` service key and default URLs) in a generated copy, so this package is not edited per emulator.
- An operation the emulator does not implement (HTTP 501) ends the run with an error that names it.

## Implements Strategies

- `comms.events.pub-sub`
- `comms.events.pub-sub.sns`

## Install

Installed automatically as a project dependency (`@thonnas/queue-sns` in root `thonnas-package.json`). No manual steps; `thonnas config resolve` derives `QUEUE_SNS_*` exports and `thonnas start` provisions the topic/queues against LocalStack for development and beta.

## Usage

Feature modules never call AWS SDKs directly. Use the `@thonnas/tm-events-sns` module's `createSnsThonnasEvents`/`createSqsThonnasEventConsumer` adapters, which read the `QUEUE_SNS_*` exports this component derives (topic ARN, region, per-consumer queue URL map).

## Testing

`npx tsx scripts/provision-bus.ts` provisions the topic/queues against a running LocalStack for manual verification. `thonnas component build` runs this component's unit tests as part of validation.

## Notes

Domain event catalog and ports live in `@thonnas/contracts`. The SNS/SQS adapter module is `@thonnas/tm-events-sns`. This component is infrastructure only. MQTT is not the domain bus.

