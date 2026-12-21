// @intent CDK app entry for the emulator matrix: synthesize the one family chosen by the runner
import { DEFAULT_EMULATOR_REGION } from './emulator-config';
import { getFamily } from './families';

const familyName = process.env.INFRA_CDK_MATRIX_FAMILY ?? '';
const family = getFamily(familyName);

const app = family.build({
  region: process.env.CDK_DEFAULT_REGION ?? DEFAULT_EMULATOR_REGION,
  rootDomain: process.env.INFRA_CDK_MATRIX_ROOT_DOMAIN ?? 'example.com',
  hostedZoneId: process.env.INFRA_CDK_MATRIX_HOSTED_ZONE_ID || undefined,
  certificateArn: process.env.INFRA_CDK_MATRIX_CERT_ARN || undefined,
  certificateStatus: process.env.INFRA_CDK_MATRIX_CERT_STATUS || undefined,
  suffix: process.env.INFRA_CDK_MATRIX_SUFFIX ?? 'local',
});
app.synth();

