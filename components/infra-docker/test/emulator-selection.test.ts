// @intent Test emulator selection (FEAT-001): default, explicit values, errors, filtering, and the two extras families
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULT_EMULATOR,
  filterToSelectedEmulator,
  findEmulatorCandidates,
  readSelectionFromProjectConfig,
  buildEmulatorCompatVariables,
  referencesInertEmulator,
  rewriteConsumerCompose,
  resolveEmulatorSelection,
  type EmulatorCandidateInput,
} from '../scripts/lib/emulator-selection.js';
import {
  collectEmulatorS3BucketsFromInfra,
  collectEmulatorServicesFromInfra,
  unionLocalstackS3Buckets,
  unionLocalstackServices,
} from '../scripts/lib/localstack-services.js';

const localstack: EmulatorCandidateInput = {
  componentKey: 'infra-localstack',
  strategies: ['infra.container.compose-host', 'infra.aws.localstack', 'infra.aws.emulator'],
};
const emulator: EmulatorCandidateInput = {
  componentKey: 'infra-aws-emulator',
  strategies: ['infra.container.compose-host', 'infra.aws.emulator'],
};
const other: EmulatorCandidateInput = { componentKey: 'queue-sns', strategies: ['comms.events.pub-sub.sns'] };

const resolve = (
  components: EmulatorCandidateInput[],
  options: { processEnv?: NodeJS.ProcessEnv; projectConfig?: Record<string, Record<string, unknown>>; env?: string } = {},
) =>
  resolveEmulatorSelection({
    env: options.env ?? 'development',
    processEnv: options.processEnv ?? {},
    projectConfig: options.projectConfig,
    components,
  });

describe('findEmulatorCandidates', () => {
  it('returns only components that list infra.aws.emulator, sorted and unique', () => {
    assert.deepStrictEqual(findEmulatorCandidates([emulator, other, localstack, emulator]), [
      'infra-aws-emulator',
      'infra-localstack',
    ]);
  });
  it('does not treat the older infra.aws.localstack strategy alone as an emulator implementer', () => {
    assert.deepStrictEqual(
      findEmulatorCandidates([{ componentKey: 'old-localstack', strategies: ['infra.aws.localstack'] }]),
      [],
    );
  });
});

describe('readSelectionFromProjectConfig', () => {
  it('prefers the env section over default, and ignores empty strings', () => {
    const config = {
      default: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' },
      development: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' },
    };
    assert.strictEqual(readSelectionFromProjectConfig(config, 'development'), 'infra-aws-emulator');
    assert.strictEqual(readSelectionFromProjectConfig(config, 'beta'), 'infra-localstack');
    assert.strictEqual(
      readSelectionFromProjectConfig({ default: { INFRA_CDK_AWS_EMULATOR: '  ' } }, 'development'),
      undefined,
    );
    assert.strictEqual(readSelectionFromProjectConfig(undefined, 'development'), undefined);
  });
});

describe('resolveEmulatorSelection', () => {
  it('defaults to infra-localstack when both are installed and nothing is set', () => {
    const result = resolve([localstack, emulator]);
    assert.strictEqual(result.selected, DEFAULT_EMULATOR);
    assert.strictEqual(result.source, 'default');
  });

  it('uses project/config.json when set', () => {
    const result = resolve([localstack, emulator], {
      projectConfig: { development: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } },
    });
    assert.deepStrictEqual([result.selected, result.source], ['infra-aws-emulator', 'project/config.json']);
  });

  it('lets a non-empty environment variable win over project/config.json, and ignores an empty one', () => {
    const projectConfig = { default: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } };
    const fromEnv = resolve([localstack, emulator], { processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' }, projectConfig });
    assert.deepStrictEqual([fromEnv.selected, fromEnv.source], ['infra-localstack', 'environment']);
    const emptyEnv = resolve([localstack, emulator], { processEnv: { INFRA_CDK_AWS_EMULATOR: '' }, projectConfig });
    assert.deepStrictEqual([emptyEnv.selected, emptyEnv.source], ['infra-aws-emulator', 'project/config.json']);
  });

  it('rejects an unknown value and names the value, its source and the installed candidates', () => {
    assert.throws(
      () => resolve([localstack, emulator], { processEnv: { INFRA_CDK_AWS_EMULATOR: 'nope' } }),
      /INFRA_CDK_AWS_EMULATOR="nope" \(from environment\).*infra-aws-emulator, infra-localstack/,
    );
  });

  it('rejects a value that names a component which does not implement the strategy', () => {
    assert.throws(
      () => resolve([localstack, emulator, other], { processEnv: { INFRA_CDK_AWS_EMULATOR: 'queue-sns' } }),
      /does not name an installed component that implements infra\.aws\.emulator/,
    );
  });

  it('rejects an explicit value when no implementer is installed', () => {
    assert.throws(() => resolve([other], { processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-localstack' } }), /\(none\)/);
  });

  it('works when only one emulator is installed, with no setting (install or remove needs no edit)', () => {
    assert.strictEqual(resolve([emulator]).selected, 'infra-aws-emulator');
    assert.strictEqual(resolve([localstack]).selected, 'infra-localstack');
  });

  it('selects nothing when no emulator is installed', () => {
    const result = resolve([other]);
    assert.strictEqual(result.selected, undefined);
    assert.deepStrictEqual(result.candidates, []);
  });

  it('fails with a clear message when several non-default implementers exist and nothing is set', () => {
    const second: EmulatorCandidateInput = { componentKey: 'infra-other-emulator', strategies: ['infra.aws.emulator'] };
    assert.throws(() => resolve([emulator, second]), /Set INFRA_CDK_AWS_EMULATOR/);
  });
});

describe('filterToSelectedEmulator', () => {
  const entries = ['api-nest', 'infra-aws-emulator', 'infra-localstack', 'queue-sns'].map((componentKey) => ({ componentKey }));

  it('keeps only the selected emulator and every non-emulator entry', () => {
    const selection = resolve([localstack, emulator, other], { processEnv: { INFRA_CDK_AWS_EMULATOR: 'infra-aws-emulator' } });
    assert.deepStrictEqual(
      filterToSelectedEmulator(entries, selection).map((e) => e.componentKey),
      ['api-nest', 'infra-aws-emulator', 'queue-sns'],
    );
  });

  it('with the default selection drops only the other emulator', () => {
    const selection = resolve([localstack, emulator, other]);
    assert.deepStrictEqual(
      filterToSelectedEmulator(entries, selection).map((e) => e.componentKey),
      ['api-nest', 'infra-localstack', 'queue-sns'],
    );
  });

  it('leaves a project without emulators untouched', () => {
    const selection = resolve([other]);
    assert.strictEqual(filterToSelectedEmulator(entries, selection).length, entries.length);
  });
});

describe('extras from both families', () => {
  const infra = {
    default: {
      extras: { 'infra.aws.localstack.services': ['s3', 'secretsmanager'], 'infra.aws.localstack.s3Buckets': ['legacy-bucket'] },
    },
    other: {
      nested: { extras: { 'infra.aws.emulator.services': ['sns', 'sqs', 's3'], 'infra.aws.emulator.s3Buckets': ['new-bucket'] } },
    },
  };

  it('unions services from infra.aws.emulator.* and infra.aws.localstack.*', () => {
    assert.strictEqual(unionLocalstackServices(collectEmulatorServicesFromInfra(infra)), 's3,secretsmanager,sns,sqs');
  });

  it('unions buckets from both families', () => {
    assert.strictEqual(unionLocalstackS3Buckets(collectEmulatorS3BucketsFromInfra(infra)), 'legacy-bucket,new-bucket');
  });

  it('a legacy-only package gives the same list as before', () => {
    const legacy = { default: { extras: { 'infra.aws.localstack.services': ['sns', 'sqs'] } } };
    assert.strictEqual(unionLocalstackServices(collectEmulatorServicesFromInfra(legacy)), 'sns,sqs');
  });

  it('ignores non-string and blank entries', () => {
    const odd = { extras: { 'infra.aws.emulator.services': ['sns', '', '  ', 3, null] } };
    assert.deepStrictEqual(collectEmulatorServicesFromInfra(odd), ['sns']);
  });
});

describe('referencesInertEmulator', () => {
  const selection = { selected: 'infra-aws-emulator', source: 'project/config.json' as const, candidates: ['infra-aws-emulator', 'infra-localstack'] };
  it('finds a depends_on that names the unselected emulator', () => {
    const text = 'services:\n  queue-sns:\n    depends_on:\n      infra-localstack:\n        condition: service_healthy\n';
    assert.deepStrictEqual(referencesInertEmulator(text, selection), ['infra-localstack']);
  });
  it('finds it inside an endpoint URL', () => {
    assert.deepStrictEqual(referencesInertEmulator('AWS_ENDPOINT_URL: http://infra-localstack:4566', selection), ['infra-localstack']);
  });
  it('does not match longer names such as the volume or the network alias', () => {
    assert.deepStrictEqual(referencesInertEmulator('volumes:\n  infra-localstack-data:\naliases:\n  - infra-cdk-localstack\n', selection), []);
  });
  it('finds nothing when the selected emulator is the one named', () => {
    assert.deepStrictEqual(referencesInertEmulator('depends_on:\n  infra-aws-emulator:\n', selection), []);
  });
});

describe('rewriteConsumerCompose', () => {
  const toEmulator = { selected: 'infra-aws-emulator', source: 'project/config.json' as const, candidates: ['infra-aws-emulator', 'infra-localstack'] };
  const toLocalstack = { selected: 'infra-localstack', source: 'default' as const, candidates: ['infra-aws-emulator', 'infra-localstack'] };
  const QUEUE_SNS = [
    'services:',
    '  queue-sns:',
    '    environment:',
    '      AWS_ENDPOINT_URL: ${INFRA_LOCALSTACK_ENDPOINT:-http://infra-localstack:4566}',
    '      INFRA_LOCALSTACK_ENDPOINT: ${INFRA_LOCALSTACK_ENDPOINT:-http://infra-localstack:4566}',
    '    depends_on:',
    '      infra-localstack:',
    '        condition: service_healthy',
    '    volumes:',
    '      - infra-localstack-data:/var/lib/localstack',
    '    networks:',
    '      - infra-cdk-localstack',
    '',
  ].join('\n');

  it('replaces the depends_on key and the default URLs with the selected emulator', () => {
    const result = rewriteConsumerCompose(QUEUE_SNS, toEmulator);
    assert.ok(result);
    assert.match(result.text, /\n {6}infra-aws-emulator:\n {8}condition: service_healthy/);
    assert.equal((result.text.match(/https:\/\/infra-aws-emulator:9297/g) ?? []).length, 2);
    assert.ok(!/http:\/\/infra-localstack:4566/.test(result.text));
    assert.deepStrictEqual(result.unknown, []);
  });

  it('keeps variable names and longer names that merely start with the service name', () => {
    const result = rewriteConsumerCompose(QUEUE_SNS, toEmulator);
    assert.ok(result);
    assert.match(result.text, /INFRA_LOCALSTACK_ENDPOINT: \$\{INFRA_LOCALSTACK_ENDPOINT:-https/);
    assert.match(result.text, /infra-localstack-data:\/var\/lib\/localstack/);
    assert.match(result.text, /- infra-cdk-localstack/);
  });

  it('does nothing when the file names only the selected emulator or neither', () => {
    assert.equal(rewriteConsumerCompose(QUEUE_SNS, toLocalstack), undefined);
    assert.equal(rewriteConsumerCompose('services:\n  web:\n    image: nginx\n', toEmulator), undefined);
  });

  it('works in the other direction (a file naming the emulator while LocalStack is selected)', () => {
    const text = 'depends_on:\n  infra-aws-emulator:\n    condition: service_healthy\nenvironment:\n  X: https://infra-aws-emulator:9297\n';
    const result = rewriteConsumerCompose(text, toLocalstack);
    assert.ok(result);
    assert.match(result.text, /\n {2}infra-localstack:\n/);
    assert.match(result.text, /X: http:\/\/infra-localstack:4566/);
  });

  it('reports an unselected emulator it has no profile for', () => {
    const selection = { selected: 'infra-aws-emulator', source: 'default' as const, candidates: ['infra-aws-emulator', 'infra-moto'] };
    const result = rewriteConsumerCompose('depends_on:\n  infra-moto:\n', selection);
    assert.ok(result);
    assert.deepStrictEqual(result.unknown, ['infra-moto']);
    assert.equal(result.text, 'depends_on:\n  infra-moto:\n');
  });
});

describe('buildEmulatorCompatVariables', () => {
  it('gives the endpoint, region and the workspace paths of the credentials and the proxy CA', () => {
    const vars = buildEmulatorCompatVariables({ selected: 'infra-aws-emulator', componentPath: 'components/infra-aws-emulator' });
    assert.deepStrictEqual(vars, {
      INFRA_LOCALSTACK_ENDPOINT: 'https://infra-aws-emulator:9297',
      INFRA_LOCALSTACK_REGION: 'us-east-1',
      INFRA_AWS_EMULATOR_WORKSPACE_CREDENTIALS_FILE: '/workspace/components/infra-aws-emulator/generated/runtime/9297/emulator_credentials',
      INFRA_AWS_EMULATOR_WORKSPACE_PROXY_CA: '/workspace/components/infra-aws-emulator/generated/runtime/proxy/ca.pem',
    });
  });

  it('honors a region and tidies slashes', () => {
    const vars = buildEmulatorCompatVariables({ selected: 'infra-aws-emulator', componentPath: '/components/infra-aws-emulator/', region: ' eu-west-1 ' });
    assert.equal(vars.INFRA_LOCALSTACK_REGION, 'eu-west-1');
    assert.match(vars.INFRA_AWS_EMULATOR_WORKSPACE_PROXY_CA, /^\/workspace\/components\/infra-aws-emulator\/generated/);
  });

  it('gives nothing for LocalStack or when no emulator is selected (LocalStack output stays identical)', () => {
    assert.deepStrictEqual(buildEmulatorCompatVariables({ selected: 'infra-localstack', componentPath: 'components/infra-localstack' }), {});
    assert.deepStrictEqual(buildEmulatorCompatVariables({ selected: undefined, componentPath: '' }), {});
  });
});

