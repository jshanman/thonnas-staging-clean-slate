import { CloudFormationClient } from '@aws-sdk/client-cloudformation';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { runBeaconCdkDeploy } from './cdk-runner';
import type { BeaconDeps } from './provision';

// @intent The only place that builds real AWS clients for the beacon commands (everything else takes BeaconDeps).
export function createRealBeaconDeps(region: string, extra: Partial<BeaconDeps> = {}): BeaconDeps {
  return {
    ssm: new SSMClient({ region }),
    s3: new S3Client({ region }),
    cfn: new CloudFormationClient({ region }),
    lambda: new LambdaClient({ region }),
    resolveAccount: async () => {
      const out = await new STSClient({ region }).send(new GetCallerIdentityCommand({}));
      if (!out.Account) throw new Error('Unable to determine the AWS account (pass --account-id)');
      return out.Account;
    },
    runCdkDeploy: runBeaconCdkDeploy,
    ...extra,
  };
}

