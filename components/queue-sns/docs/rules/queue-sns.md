---
alwaysApply: true
description: SNS+SQS broker for domain events; feature modules must not import AWS SDK
---

# Component: Queue SNS

## Summary

One SNS topic per project environment (`{project}-{envCode}-thonnas-events`) and one SQS queue per `thonnas-events.json` `consumerId`. Feature modules inject `ThonnasEvents` / `ThonnasEventConsumer` and never import AWS SDK types.

## When to Use

Portable domain events on SNS+SQS (standard, not FIFO).

## When NOT to Use

MQTT as the domain bus. AWS SDK inside tm-user or tm-ecommerce.

## Rules

- Do not put AWS SDK types in feature-module rules or feature source.
- Contribute LocalStack services `sns` and `sqs` via extras; do not ship a second LocalStack container.
- Depend on `@thonnas/infra-localstack`, not infra-cdk, for the emulator.
- With the AWS Emulator selected (`INFRA_CDK_AWS_EMULATOR=infra-aws-emulator`) the provisioning service only verifies what infra-cdk's apply created and reads the generated credentials file; never create resources there, and keep the LocalStack path (`test/test`, plain http) unchanged.

