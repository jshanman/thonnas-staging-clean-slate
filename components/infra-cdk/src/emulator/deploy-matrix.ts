// @intent Deploy each infra-cdk stack family to the local AWS Emulator and return the per-family results (used by the matrix CLI and emulator-validate)
// Importing this module has no side effects; the CLI wrappers decide what to print and write.
import fs from 'node:fs';
import path from 'node:path';
import { ACMClient } from '@aws-sdk/client-acm';
import { CloudFormationClient, DescribeStackResourcesCommand } from '@aws-sdk/client-cloudformation';
import { Route53Client } from '@aws-sdk/client-route-53';
import { isBootstrapped, markBootstrapped } from '../utils/bootstrap-check';
import { appArgFor, cdkVersion, runCdkCli } from './cdk-cli';
import { EMULATOR_ACCOUNT_ID } from './emulator-config';
import { fallbackFailureMessage, parseDeployFailures } from './failure-parser';
import type { FamilyContext, FamilySpec } from './families';
import { ensureCertificate, ensureHostedZone, type CertificateInfo } from './lookups';
import {
  isNoChangeDeploy,
  notAttemptedResult,
  selectFamilies,
  type FamilyResult,
  type MatrixArgs,
  type MatrixReport,
} from './matrix-report';
import { prepareEmulatorTarget } from './prepare';

const COMPONENT_ROOT = path.resolve(__dirname, '..', '..');
export const DEFAULT_OUT_DIR = path.join(COMPONENT_ROOT, 'generated', 'emulator');
// The emulator's ACM rejects .local domains (infra-cdk's development fallback), so the matrix uses a reserved public-looking name.
export const DEFAULT_ROOT_DOMAIN = process.env.INFRA_CDK_MATRIX_ROOT_DOMAIN ?? 'example.com';

export interface RunMatrixOptions {
  outDir?: string;
  rootDomain?: string;
  log?: (message: string) => void;
}

// @intent List the CloudFormation resource types actually present in a family's deployed stacks
async function deployedResourceTypes(cfn: CloudFormationClient, stackIds: string[]): Promise<Set<string>> {
  const types = new Set<string>();
  for (const stackName of stackIds) {
    try {
      const result = await cfn.send(new DescribeStackResourcesCommand({ StackName: stackName }));
      for (const resource of result.StackResources ?? []) {
        if (resource.ResourceType) types.add(resource.ResourceType);
      }
    } catch {
      // a stack that is not deployed contributes no resources
    }
  }
  return types;
}

// @intent Detect stacks left by an earlier run: a repeat deploy of those proves no creation
async function anyStackExists(cfn: CloudFormationClient, stackIds: string[]): Promise<boolean> {
  for (const stackName of stackIds) {
    try {
      await cfn.send(new DescribeStackResourcesCommand({ StackName: stackName }));
      return true;
    } catch {
      // not deployed
    }
  }
  return false;
}

const PREEXISTING_NOTE = 'stacks already existed (earlier run): not a fresh create; restart the emulator for a clean run';

/** Run the selected families against the emulator (env development, emulator mode requested) and return what happened. */
export async function runMatrix(args: MatrixArgs, options: RunMatrixOptions = {}): Promise<MatrixReport> {
  const OUT_DIR = options.outDir ?? DEFAULT_OUT_DIR;
  const ROOT_DOMAIN = options.rootDomain ?? DEFAULT_ROOT_DOMAIN;
  const log = options.log ?? ((message: string): void => console.log(message));
  const prepared = await prepareEmulatorTarget('development', undefined, { log });
  if (!prepared) {
    throw new Error('Emulator mode was not requested. Set INFRA_CDK_TARGET=aws-emulator (env development) and source endpoint.env.');
  }
  const { settings } = prepared;
  const { run, notAttempted } = selectFamilies(args);
  fs.mkdirSync(path.join(OUT_DIR, 'logs'), { recursive: true });

  const version = await cdkVersion(COMPONENT_ROOT, process.env);
  log(`[matrix] aws-cdk CLI: ${version ?? 'unknown'}`);

  // Bootstrap once, idempotently.
  if (run.length > 0) {
    if (await isBootstrapped(EMULATOR_ACCOUNT_ID, settings.region, { cloudFormationFallback: true })) {
      log(`[matrix] aws://${EMULATOR_ACCOUNT_ID}/${settings.region} is already bootstrapped.`);
    } else {
      log(`[matrix] Bootstrapping aws://${EMULATOR_ACCOUNT_ID}/${settings.region}...`);
      const boot = await runCdkCli(['bootstrap', `aws://${EMULATOR_ACCOUNT_ID}/${settings.region}`, '--no-notices'], {
        cwd: COMPONENT_ROOT,
        env: process.env,
        echo: true,
      });
      if (boot.code !== 0) throw new Error(`cdk bootstrap failed (exit ${boot.code}).`);
      markBootstrapped(EMULATOR_ACCOUNT_ID, settings.region);
    }
  }

  // Prerequisites that hosted-zone lookups and the ALB need.
  const needs = new Set(run.flatMap((f) => f.needs));
  let hostedZoneId: string | undefined;
  let certificate: CertificateInfo | undefined;
  if (needs.has('hostedZone')) {
    hostedZoneId = await ensureHostedZone(new Route53Client({ region: settings.region }), ROOT_DOMAIN);
    log(`[matrix] Hosted zone for ${ROOT_DOMAIN}: ${hostedZoneId}`);
  }
  if (needs.has('certificate')) {
    certificate = await ensureCertificate(new ACMClient({ region: settings.region }), `*.${ROOT_DOMAIN}`);
    log(`[matrix] Certificate for *.${ROOT_DOMAIN}: ${certificate.status}`);
  }

  const context: FamilyContext = {
    region: settings.region,
    rootDomain: ROOT_DOMAIN,
    hostedZoneId,
    certificateArn: certificate?.arn,
    certificateStatus: certificate?.status,
    suffix: process.env.INFRA_CDK_MATRIX_SUFFIX ?? 'matrix',
  };

  const entry = path.join(__dirname, 'deploy-app.js');
  const cfn = new CloudFormationClient({ region: settings.region });
  const results: FamilyResult[] = [];

  const deploy = async (family: FamilySpec, pass: 1 | 2) => {
    const outputsFile = path.join(OUT_DIR, `outputs-${family.name}.json`);
    const result = await runCdkCli(
      [
        'deploy',
        '--all',
        '--app',
        appArgFor(entry),
        '--require-approval',
        'never',
        '--no-notices',
        '--output',
        path.join(OUT_DIR, 'cdk.out', family.name),
        '--outputs-file',
        outputsFile,
      ],
      {
        cwd: COMPONENT_ROOT,
        env: {
          ...process.env,
          INFRA_CDK_MATRIX_FAMILY: family.name,
          INFRA_CDK_MATRIX_ROOT_DOMAIN: context.rootDomain,
          INFRA_CDK_MATRIX_HOSTED_ZONE_ID: context.hostedZoneId ?? '',
          INFRA_CDK_MATRIX_CERT_ARN: context.certificateArn ?? '',
          INFRA_CDK_MATRIX_CERT_STATUS: context.certificateStatus ?? '',
          INFRA_CDK_MATRIX_SUFFIX: context.suffix,
        },
      },
    );
    fs.writeFileSync(path.join(OUT_DIR, 'logs', `${family.name}-${pass}.log`), result.output);
    return result;
  };

  for (const family of run) {
    log(`[matrix] Deploying family "${family.name}" (${family.stackIds.join(', ')})...`);
    const preexisting = await anyStackExists(cfn, family.stackIds);
    const first = await deploy(family, 1);
    if (first.code !== 0) {
      const failures = parseDeployFailures(first.output);
      results.push({
        name: family.name,
        status: 'fail',
        firstDeploy: 'failed',
        secondDeploy: 'skipped',
        failure: failures[0] ?? { message: fallbackFailureMessage(first.output) },
        secretsConfirmed: family.createsSecrets ? false : null,
        missingResources: [],
        resourceTypes: [...(await deployedResourceTypes(cfn, family.stackIds))].sort(),
        // @intent A failure on top of stacks left by an earlier run can differ from the first-run failure (for example a leftover rollback): say so
        ...(preexisting ? { note: PREEXISTING_NOTE } : {}),
      });
      continue;
    }
    const second = await deploy(family, 2);
    const noChange = second.code === 0 && isNoChangeDeploy(second.output, family.stackIds);
    const deployed = await deployedResourceTypes(cfn, family.stackIds);
    const missing = family.requiredResourceTypes.filter((type) => !deployed.has(type));
    const secretsConfirmed = family.createsSecrets ? deployed.has('AWS::SecretsManager::Secret') : null;
    const failedSecond = second.code !== 0;
    results.push({
      name: family.name,
      status: failedSecond || missing.length > 0 ? 'fail' : 'pass',
      firstDeploy: 'success',
      secondDeploy: failedSecond ? 'skipped' : noChange ? 'no-changes' : 'changed',
      failure: failedSecond
        ? parseDeployFailures(second.output)[0] ?? { message: fallbackFailureMessage(second.output) }
        : missing.length > 0
          ? { message: `deploy succeeded but required resources are missing: ${missing.join(', ')}` }
          : null,
      secretsConfirmed,
      missingResources: missing,
      resourceTypes: [...deployed].sort(),
      ...(preexisting ? { note: PREEXISTING_NOTE } : {}),
    });
  }
  for (const family of notAttempted) results.push(notAttemptedResult(family));

  return {
    generatedAt: new Date().toISOString(),
    endpoint: settings.endpoint,
    ...(settings.version ? { emulatorVersion: settings.version } : {}),
    cdkVersion: version,
    families: results,
  };
}

