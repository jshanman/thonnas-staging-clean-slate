import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { candidateSecretIds } = require('./awsSecretsManager.provider.js') as {
  candidateSecretIds: (args: {
    componentKey: string;
    secretName: string;
    env: string;
    deploySlug?: string;
    ownNamespaceOnly?: boolean;
  }) => string[];
};

describe('awsSecretsManager candidateSecretIds', () => {
  const prev = process.env.THONNAS_PROJECT_NAME;

  afterEach(() => {
    if (prev === undefined) delete process.env.THONNAS_PROJECT_NAME;
    else process.env.THONNAS_PROJECT_NAME = prev;
  });

  it('prefers full secret paths and project-prefixes bare names', () => {
    process.env.THONNAS_PROJECT_NAME = 'Demo Proj';
    expect(candidateSecretIds({ componentKey: 'dbt-mongo', secretName: 'docdb', env: 'staging' })).toEqual([
      'demoproj/staging/dbt-mongo/docdb',
      'staging/dbt-mongo/docdb',
      'dbt-mongo/staging/docdb',
    ]);
    expect(
      candidateSecretIds({
        componentKey: 'dbt-mongo',
        secretName: 'staging/dbt-mongo/docdb',
        env: 'staging',
      }),
    ).toEqual(['staging/dbt-mongo/docdb', 'demoproj/staging/dbt-mongo/docdb']);
  });

  it('tries the deploy slug names first, then inherits the env names', () => {
    process.env.THONNAS_PROJECT_NAME = 'Demo Proj';
    expect(
      candidateSecretIds({ componentKey: 'api', secretName: 'JWT', env: 'staging', deploySlug: 'Feat-1' }),
    ).toEqual(['demoproj/staging/feat-1/api/JWT', 'staging/feat-1/api/JWT', 'demoproj/staging/api/JWT', 'staging/api/JWT']);
  });

  it('never inherits a managed data store credential, or anything asked for with ownNamespaceOnly', () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    for (const kind of ['postgres', 'docdb', 'redis', 'search']) {
      expect(candidateSecretIds({ componentKey: 'db', secretName: kind, env: 'staging', deploySlug: 'feat-1' })).toEqual([
        `demo/staging/feat-1/db/${kind}`,
        `staging/feat-1/db/${kind}`,
      ]);
    }
    expect(
      candidateSecretIds({ componentKey: 'api', secretName: 'JWT', env: 'staging', deploySlug: 'feat-1', ownNamespaceOnly: true }),
    ).toEqual(['demo/staging/feat-1/api/JWT', 'staging/feat-1/api/JWT']);
  });

  it('an empty or all-separator slug is no slug: the unslugged candidates are unchanged', () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const plain = candidateSecretIds({ componentKey: 'api', secretName: 'JWT', env: 'staging' });
    expect(plain).toEqual(['demo/staging/api/JWT', 'staging/api/JWT', 'api/staging/JWT']);
    expect(candidateSecretIds({ componentKey: 'api', secretName: 'JWT', env: 'staging', deploySlug: '--' })).toEqual(plain);
  });

  it('reads the slug from THONNAS_DEPLOY_SLUG when none is passed', () => {
    process.env.THONNAS_PROJECT_NAME = 'Demo Proj';
    process.env.THONNAS_DEPLOY_SLUG = 'feat-2';
    try {
      expect(candidateSecretIds({ componentKey: 'api', secretName: 'JWT', env: 'staging' })[0]).toBe(
        'demoproj/staging/feat-2/api/JWT',
      );
    } finally {
      delete process.env.THONNAS_DEPLOY_SLUG;
    }
  });

  it('falls back to thonnas-package.json "name" via THONNAS_PROJECT_ROOT when THONNAS_PROJECT_NAME is unset', () => {
    delete process.env.THONNAS_PROJECT_NAME;
    const prevRoot = process.env.THONNAS_PROJECT_ROOT;
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-secrets-provider-test-'));
    fs.writeFileSync(
      path.join(tmpRoot, 'thonnas-package.json'),
      JSON.stringify({ name: 'tmp-feat013-phase3-live-proof', thonnas: { package_type: 'project' } }),
    );
    process.env.THONNAS_PROJECT_ROOT = tmpRoot;
    try {
      expect(candidateSecretIds({ componentKey: 'dbt-postgres', secretName: 'postgres', env: 'staging' })).toEqual([
        'tmp-feat013-phase3-live-proof/staging/dbt-postgres/postgres',
        'staging/dbt-postgres/postgres',
        'dbt-postgres/staging/postgres',
      ]);
    } finally {
      if (prevRoot === undefined) delete process.env.THONNAS_PROJECT_ROOT;
      else process.env.THONNAS_PROJECT_ROOT = prevRoot;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});



// @intent FEAT-018 phase 5 (P11): only "not found" is absent; credential, server and endpoint failures degrade with a hint
describe('awsSecretsManager provider read semantics', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const http = require('node:http') as typeof import('node:http');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const provider = require('./awsSecretsManager.provider.js') as {
    createSecretsProvider: () => {
      supportsEnv(env: string): boolean;
      available?: () => Promise<boolean>;
      activationHint?: (env: string) => string | undefined;
      resolve(args: Record<string, string>): Promise<unknown>;
      store(args: Record<string, string>): Promise<void>;
      delete(args: Record<string, string>): Promise<void>;
    };
    endpointProblem: (endpoint: string | undefined, env: string) => string | undefined;
  };
  const KEYS = ['AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_ENDPOINT_URL', 'AWS_SECRETS_MANAGER_ENDPOINT', 'AWS_ACCESS_KEY_ID', 'AWS_PROFILE', 'AWS_CONFIG_FILE', 'THONNAS_PROJECT_NAME'];
  const saved: Record<string, string | undefined> = {};
  let server: import('node:http').Server;
  let mode: 'ok' | 'error500' | 'denied' | 'scoped' = 'ok';
  const secrets = new Map<string, string>();
  let endpointUrl = '';
  const args = { componentKey: 'api', secretName: 'K', env: 'development' };

  beforeAll(async () => {
    for (const k of KEYS) saved[k] = process.env[k];
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const target = String(req.headers['x-amz-target'] ?? '').split('.').pop();
        const payload = body ? JSON.parse(body) : {};
        const send = (status: number, json: unknown) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/x-amz-json-1.1');
          res.end(JSON.stringify(json));
        };
        if (mode === 'error500') return send(500, { __type: 'InternalFailure', message: 'boom' });
        if (mode === 'denied') return send(400, { __type: 'UnrecognizedClientException', message: 'bad token' });
        const id = payload.SecretId ?? payload.Name;
        if (mode === 'scoped' && !String(id).startsWith('p5/')) return send(400, { __type: 'AccessDeniedException', message: 'not allowed' });
        if (target === 'GetSecretValue') return secrets.has(id) ? send(200, { SecretString: secrets.get(id) }) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
        if (target === 'PutSecretValue') return secrets.has(id) ? (secrets.set(id, payload.SecretString), send(200, {})) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
        if (target === 'CreateSecret') return (secrets.set(id, payload.SecretString), send(200, {}));
        if (target === 'DeleteSecret') return secrets.has(id) ? (secrets.delete(id), send(200, {})) : send(400, { __type: 'ResourceNotFoundException', message: 'nf' });
        return send(400, { __type: 'UnknownOperation', message: String(target) });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as import('node:net').AddressInfo).port;
    for (const k of KEYS) delete process.env[k];
    endpointUrl = `http://127.0.0.1:${port}`;
    process.env.THONNAS_PROJECT_NAME = 'p5';
  });
  afterAll(async () => {
    for (const k of KEYS) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
    await new Promise((r) => server.close(r));
  });
  beforeEach(() => {
    mode = 'ok';
    secrets.clear();
    process.env.AWS_ENDPOINT_URL = endpointUrl;
    delete process.env.AWS_CONFIG_FILE;
  });

  it('a slugged deployment inherits the env secret, prefers its own, and writes and deletes only its own', async () => {
    const p = provider.createSecretsProvider();
    const slugged = { componentKey: 'api', secretName: 'K', env: 'staging', deploySlug: 'feat-1' };
    secrets.set('p5/staging/api/K', 'env-value');
    expect(await p.resolve(slugged)).toBe('env-value');
    await p.store({ ...slugged, value: 'slug-value' });
    expect(secrets.get('p5/staging/feat-1/api/K')).toBe('slug-value');
    expect(secrets.get('p5/staging/api/K')).toBe('env-value');
    expect(await p.resolve(slugged)).toBe('slug-value');
    await p.delete(slugged);
    expect(secrets.has('p5/staging/feat-1/api/K')).toBe(false);
    expect(secrets.get('p5/staging/api/K')).toBe('env-value');
    // the env never sees a slug's secret
    secrets.clear();
    secrets.set('p5/staging/feat-1/api/K', 'slug-value');
    expect(await p.resolve({ componentKey: 'api', secretName: 'K', env: 'staging' })).toBeUndefined();
  });

  it('a slugged deployment does not read the env\'s managed database credentials', async () => {
    const p = provider.createSecretsProvider();
    secrets.set('p5/staging/db/postgres', JSON.stringify({ host: 'env-db', password: 'x' }));
    expect(await p.resolve({ componentKey: 'db', secretName: 'postgres', env: 'staging', deploySlug: 'feat-1' })).toBeUndefined();
  });

  it('works against a loopback emulator with no region and no credentials (selected for a local env)', async () => {
    const p = provider.createSecretsProvider();
    expect(p.supportsEnv('development')).toBe(false); // only an explicit selection serves it
    expect(await p.resolve(args)).toBeUndefined();
    await p.store({ ...args, value: 'v1' });
    expect(await p.resolve(args)).toBe('v1');
    await p.delete(args);
    expect(await p.resolve(args)).toBeUndefined();
  });

  it('a server error degrades with a hint instead of reading as missing', async () => {
    const p = provider.createSecretsProvider();
    mode = 'error500';
    await expect(p.resolve(args)).rejects.toMatchObject({ degradesProvider: true, hint: expect.stringMatching(/could not be read/) });
  });

  it('a credential failure degrades with a login hint (beta behaviour change: no longer "not set")', async () => {
    const p = provider.createSecretsProvider();
    mode = 'denied';
    await expect(p.resolve({ ...args, env: 'beta' })).rejects.toMatchObject({ degradesProvider: true, hint: expect.stringMatching(/aws sso login|aws configure/) });
  });

  it('without a region and without a loopback endpoint the provider is unavailable with a real hint', async () => {
    delete process.env.AWS_ENDPOINT_URL;
    process.env.AWS_CONFIG_FILE = path.join(os.tmpdir(), 'does-not-exist-aws-config');
    const p = provider.createSecretsProvider();
    expect(await p.available?.()).toBe(false);
    expect(p.activationHint?.('development')).toMatch(/aws configure/);
  });

  it('refuses a non-loopback http endpoint for local envs only', () => {
    expect(provider.endpointProblem('http://10.1.2.3:4566', 'development')).toMatch(/non-loopback/);
    expect(provider.endpointProblem('http://10.1.2.3:4566', 'feature/x')).toMatch(/non-loopback/);
    expect(provider.endpointProblem('http://10.1.2.3:4566', 'beta')).toBeUndefined();
    expect(provider.endpointProblem('http://127.0.0.1:4566', 'development')).toBeUndefined();
    expect(provider.endpointProblem('https://sm.example.test', 'development')).toBeUndefined();
  });

  it('AccessDenied on a legacy candidate outside a scoped policy reads as absent; on the canonical candidate it degrades', async () => {
    const p = provider.createSecretsProvider();
    mode = 'scoped';
    expect(await p.resolve({ ...args, env: 'beta' })).toBeUndefined();
    delete process.env.THONNAS_PROJECT_NAME; // canonical candidate is now outside the allowed prefix
    await expect(p.resolve({ ...args, env: 'beta' })).rejects.toMatchObject({ degradesProvider: true });
    process.env.THONNAS_PROJECT_NAME = 'p5';
  });

  it('error text never contains a secret value', async () => {
    const p = provider.createSecretsProvider();
    await p.store({ ...args, value: 'canary-AWS-31' });
    mode = 'error500';
    const err = (await p.resolve(args).catch((e: unknown) => e)) as { message: string; hint: string };
    expect(`${err.message} ${err.hint}`).not.toContain('canary-AWS-31');
    expect(err.hint).toBeTruthy();
  });
});

describe('awsSecretsManager secretExists (presence without reading the value)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { secretExists } = require('./awsSecretsManager.provider.js') as {
    secretExists: (client: { send: (cmd: unknown) => Promise<unknown> }, candidates: string[]) => Promise<boolean>;
  };
  const prev = process.env.THONNAS_PROJECT_NAME;
  afterEach(() => {
    if (prev === undefined) delete process.env.THONNAS_PROJECT_NAME;
    else process.env.THONNAS_PROJECT_NAME = prev;
  });
  const err = (name: string) => Object.assign(new Error(name), { name });
  const clientOf = (outcomes: Record<string, 'ok' | string>) => {
    const sent: Array<{ name: string; id: string }> = [];
    return {
      sent,
      client: {
        send: async (cmd: unknown) => {
          const c = cmd as { constructor: { name: string }; input: { SecretId: string } };
          sent.push({ name: c.constructor.name, id: c.input.SecretId });
          const outcome = outcomes[c.input.SecretId] ?? 'ResourceNotFoundException';
          if (outcome === 'ok') return {};
          throw err(outcome);
        },
      },
    };
  };

  it('is true when DescribeSecret finds it, and never issues GetSecretValue', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client, sent } = clientOf({ 'demo/beta/api/token': 'ok' });
    await expect(secretExists(client, ['demo/beta/api/token'])).resolves.toBe(true);
    expect(sent.map((s) => s.name)).toEqual(['DescribeSecretCommand']);
  });

  it('is false when every candidate is not found', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client } = clientOf({});
    await expect(secretExists(client, ['demo/beta/api/token', 'beta/api/token'])).resolves.toBe(false);
  });

  it('treats a denial outside the project prefix as not-here, so a legacy name does not break the check', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client } = clientOf({ 'beta/api/token': 'AccessDeniedException' });
    await expect(secretExists(client, ['demo/beta/api/token', 'beta/api/token'])).resolves.toBe(false);
  });

  it('degrades the provider, never reports missing, when the project-scoped lookup is denied', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client } = clientOf({ 'demo/beta/api/token': 'AccessDeniedException' });
    await expect(secretExists(client, ['demo/beta/api/token', 'beta/api/token'])).rejects.toMatchObject({ degradesProvider: true });
  });

  it('degrades the provider on an unexpected error', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client } = clientOf({ 'demo/beta/api/token': 'ThrottlingException' });
    await expect(secretExists(client, ['demo/beta/api/token'])).rejects.toMatchObject({ degradesProvider: true });
  });

  it('still finds a secret under a later candidate after an earlier one is not found', async () => {
    process.env.THONNAS_PROJECT_NAME = 'demo';
    const { client } = clientOf({ 'beta/api/token': 'ok' });
    await expect(secretExists(client, ['demo/beta/api/token', 'beta/api/token'])).resolves.toBe(true);
  });
});

