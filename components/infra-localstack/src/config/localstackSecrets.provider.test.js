'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  awsEmulatorSelected,
  candidateSecretIds,
  createSecretsProvider,
  projectPrefix,
  resolveEndpoint,
} = require('./localstackSecrets.provider.js');

describe('localstackSecrets.provider', () => {
  const prev = {
    THONNAS_PROJECT_NAME: process.env.THONNAS_PROJECT_NAME,
    INFRA_LOCALSTACK_PORT: process.env.INFRA_LOCALSTACK_PORT,
    INFRA_LOCALSTACK_HOST_ENDPOINT: process.env.INFRA_LOCALSTACK_HOST_ENDPOINT,
    AWS_ENDPOINT_URL: process.env.AWS_ENDPOINT_URL,
    AWS_SECRETS_MANAGER_ENDPOINT: process.env.AWS_SECRETS_MANAGER_ENDPOINT,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('uses the same SecretId shapes as aws-secrets-manager', () => {
    process.env.THONNAS_PROJECT_NAME = 'Demo Proj';
    assert.deepEqual(candidateSecretIds({ componentKey: 'dbt-mongo', secretName: 'docdb', env: 'development' }), [
      'demoproj/development/dbt-mongo/docdb',
      'development/dbt-mongo/docdb',
      'dbt-mongo/development/docdb',
    ]);
  });

  it('sanitizes the project prefix', () => {
    process.env.THONNAS_PROJECT_NAME = 'Feat 001 Slate!';
    assert.equal(projectPrefix(), 'feat001slate');
  });

  it('resolves the host LocalStack endpoint, not the compose DNS name', () => {
    delete process.env.INFRA_LOCALSTACK_HOST_ENDPOINT;
    delete process.env.AWS_ENDPOINT_URL;
    delete process.env.AWS_SECRETS_MANAGER_ENDPOINT;
    process.env.INFRA_LOCALSTACK_PORT = '4566';
    assert.equal(resolveEndpoint(), 'http://127.0.0.1:4566');
    process.env.AWS_ENDPOINT_URL = 'http://infra-localstack:4566';
    assert.equal(resolveEndpoint(), 'http://127.0.0.1:4566');
    process.env.INFRA_LOCALSTACK_HOST_ENDPOINT = 'http://127.0.0.1:14566';
    assert.equal(resolveEndpoint(), 'http://127.0.0.1:14566');
  });

  it('is writable for development and local only', () => {
    const provider = createSecretsProvider({ projectRoot: process.cwd() });
    assert.equal(provider.id, 'localstack-secrets-manager');
    assert.equal(provider.priority, 250);
    assert.equal(provider.supportsEnv('development'), true);
    assert.equal(provider.supportsEnv('local'), true);
    assert.equal(provider.supportsEnv('feature/x'), true);
    assert.equal(provider.supportsEnv('beta'), false);
    assert.equal(provider.supportsEnv('staging'), false);
    assert.equal(provider.supportsEnv('production'), false);
  });
});

describe('localstackSecrets.provider with the AWS Emulator selected', () => {
  const tmpRoot = (config) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localstack-secrets-'));
    if (config !== undefined) {
      fs.mkdirSync(path.join(root, 'project'), { recursive: true });
      fs.writeFileSync(path.join(root, 'project', 'config.json'), config);
    }
    return root;
  };
  const prev = process.env.INFRA_CDK_AWS_EMULATOR;
  afterEach(() => {
    if (prev === undefined) delete process.env.INFRA_CDK_AWS_EMULATOR;
    else process.env.INFRA_CDK_AWS_EMULATOR = prev;
  });

  it('is active when nothing is selected or LocalStack is selected', () => {
    delete process.env.INFRA_CDK_AWS_EMULATOR;
    assert.equal(createSecretsProvider({ projectRoot: tmpRoot() }).supportsEnv('development'), true);
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-localstack';
    assert.equal(createSecretsProvider({ projectRoot: tmpRoot() }).supportsEnv('development'), true);
  });

  it('is inactive for every env when the environment variable selects infra-aws-emulator', () => {
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-aws-emulator';
    const provider = createSecretsProvider({ projectRoot: tmpRoot() });
    for (const env of ['development', 'local', 'feature/x', 'ephemeral/y', 'beta']) assert.equal(provider.supportsEnv(env), false, env);
  });

  it('follows project/config.json: the development section before default, and an environment value before both', () => {
    delete process.env.INFRA_CDK_AWS_EMULATOR;
    const emulatorInDev = tmpRoot('{"default":{"INFRA_CDK_AWS_EMULATOR":"infra-localstack"},"development":{"INFRA_CDK_AWS_EMULATOR":"infra-aws-emulator"}}');
    assert.equal(createSecretsProvider({ projectRoot: emulatorInDev }).supportsEnv('development'), false);
    const emulatorInDefault = tmpRoot('{"default":{"INFRA_CDK_AWS_EMULATOR":"infra-aws-emulator"}}');
    assert.equal(createSecretsProvider({ projectRoot: emulatorInDefault }).supportsEnv('development'), false);
    process.env.INFRA_CDK_AWS_EMULATOR = 'infra-localstack';
    assert.equal(createSecretsProvider({ projectRoot: emulatorInDev }).supportsEnv('development'), true);
  });

  it('treats an unreadable project/config.json as no selection', () => {
    delete process.env.INFRA_CDK_AWS_EMULATOR;
    assert.equal(awsEmulatorSelected(tmpRoot('not json'), {}), false);
    assert.equal(awsEmulatorSelected(tmpRoot(), { INFRA_CDK_AWS_EMULATOR: '  ' }), false);
  });
});

// @intent FEAT-018 phase 5 (P11): only a clean not-found is "absent"; an unreachable or failing LocalStack degrades with a hint
describe('localstackSecrets.provider read semantics', () => {
  const http = require('node:http');
  let server;
  let endpoint;
  let mode = 'ok';
  const store = new Map();
  const saved = {};

  const start = () =>
    new Promise((resolve) => {
      server = http.createServer((req, res) => {
        if (req.url === '/_localstack/health') {
          res.statusCode = mode === 'down' ? 503 : 200;
          return res.end('{}');
        }
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const target = String(req.headers['x-amz-target'] || '').split('.').pop();
          const payload = body ? JSON.parse(body) : {};
          const send = (status, json) => {
            res.statusCode = status;
            res.setHeader('content-type', 'application/x-amz-json-1.1');
            res.end(JSON.stringify(json));
          };
          if (mode === 'error500') return send(500, { __type: 'InternalFailure', message: 'boom' });
          const id = payload.SecretId || payload.Name;
          if (target === 'GetSecretValue') return store.has(id) ? send(200, { SecretString: store.get(id) }) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
          if (target === 'PutSecretValue') return store.has(id) ? (store.set(id, payload.SecretString), send(200, {})) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
          if (target === 'CreateSecret') return (store.set(id, payload.SecretString), send(200, {}));
          if (target === 'DeleteSecret') return store.has(id) ? (store.delete(id), send(200, {})) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
          return send(400, { __type: 'UnknownOperation', message: target });
        });
      });
      server.listen(0, '127.0.0.1', () => {
        endpoint = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

  const { before, after, beforeEach } = require('node:test');
  before(async () => {
    for (const k of ['INFRA_LOCALSTACK_HOST_ENDPOINT', 'THONNAS_PROJECT_NAME']) saved[k] = process.env[k];
    await start();
    process.env.INFRA_LOCALSTACK_HOST_ENDPOINT = endpoint;
    process.env.THONNAS_PROJECT_NAME = 'p5';
  });
  after(() => {
    for (const [k, v] of Object.entries(saved)) (v === undefined ? delete process.env[k] : (process.env[k] = v));
    return new Promise((r) => server.close(r));
  });
  beforeEach(() => {
    mode = 'ok';
    store.clear();
  });
  const req = { componentKey: 'api', componentInstanceKey: 'api', secretName: 'K', env: 'development' };
  const make = () => createSecretsProvider({ projectRoot: process.cwd() });

  it('a missing secret reads as undefined; set, get and delete work', async () => {
    const p = make();
    assert.equal(await p.resolve(req), undefined);
    await p.store({ ...req, value: 'v1' });
    assert.equal(await p.resolve(req), 'v1');
    await p.delete(req);
    assert.equal(await p.resolve(req), undefined);
  });

  it('a server error degrades the provider with a hint instead of reading as missing', async () => {
    const p = make();
    mode = 'error500';
    await assert.rejects(p.resolve(req), (e) => e.degradesProvider === true && /logs/.test(e.hint));
  });

  it('LocalStack down: available() is false and reads degrade with the start command', async () => {
    const p = make();
    mode = 'down';
    assert.equal(await p.available(), false);
    await assert.rejects(p.resolve(req), (e) => e.degradesProvider === true && /thonnas start/.test(e.hint));
    await assert.rejects(p.delete(req), (e) => e.degradesProvider === true);
  });

  it('available() is true when healthy; declares its compose service and start-on-store', async () => {
    const p = make();
    assert.equal(await p.available(), true);
    assert.deepEqual(p.prerequisites('development'), { composeServices: ['infra-localstack'] });
    assert.equal(p.startOnStore, true);
  });

  it('refuses a non-loopback http endpoint (secrets would travel in plaintext)', async () => {
    const { endpointProblem } = require('./localstackSecrets.provider.js');
    assert.match(endpointProblem('http://10.1.2.3:4566'), /non-loopback/);
    assert.equal(endpointProblem('http://127.0.0.1:4566'), undefined);
    assert.equal(endpointProblem('https://secrets.example.test'), undefined);
  });

  it('no secret value appears in error text', async () => {
    const p = make();
    await p.store({ ...req, value: 'canary-LS-77' });
    mode = 'error500';
    await assert.rejects(p.resolve(req), (e) => !`${e.message} ${e.hint}`.includes('canary-LS-77'));
  });
});

