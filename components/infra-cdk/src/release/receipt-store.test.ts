import { describe, expect, it, jest } from '@jest/globals';
import { executeRollback } from './bindings';
import { MemoryReceiptStore } from './receipt-store.memory';
import { ReceiptAlreadyExistsError, receiptParameterPath, receiptParameterPrefix } from './receipt-store';
import { SsmReceiptStore } from './receipt-store.ssm';
import { mintReleaseId, type ReleaseReceipt } from './receipt';
import {
  formatHistoryTable,
  persistSuccessfulRelease,
  putReceiptMinting,
  rollbackByReleaseId,
} from './receipt-run';

function receipt(overrides: Partial<ReleaseReceipt> = {}): ReleaseReceipt {
  return {
    schemaVersion: 1,
    releaseId: mintReleaseId(),
    env: 'staging',
    createdAt: '2026-08-31T00:00:00.000Z',
    status: 'deployed',
    packages: [{ key: 'fixture-db', binding: 'rds-postgres', from: null, to: 'noop', kind: 'noop' }],
    ...overrides,
  };
}

describe('memory receipt store', () => {
  it('puts and lists in createdAt order', async () => {
    const store = new MemoryReceiptStore();
    await store.put(receipt({ releaseId: 'a', createdAt: '2026-08-31T02:00:00.000Z' }));
    await store.put(receipt({ releaseId: 'b', createdAt: '2026-08-31T01:00:00.000Z' }));
    expect((await store.list()).map((item) => item.releaseId)).toEqual(['b', 'a']);
  });

  it('rejects overwrite=false collisions', async () => {
    const store = new MemoryReceiptStore();
    const first = receipt({ releaseId: 'same' });
    await store.put(first);
    await expect(store.put(receipt({ releaseId: 'same' }), false)).rejects.toBeInstanceOf(ReceiptAlreadyExistsError);
  });

  it('builds the SSM path from project and env, never cwd', () => {
    expect(receiptParameterPath('live-feat001', 'staging', 'abc')).toBe(
      '/thonnas/live-feat001/staging/releases/abc',
    );
  });
});

describe('persistSuccessfulRelease', () => {
  it('includes no-op rows and skips not-implemented', async () => {
    const store = new MemoryReceiptStore();
    const stored = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-db' },
        { projectRoot: '/tmp', env: 'staging', component: 'api-nest' },
      ],
      results: [
        { ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop', from: null, to: 'noop' },
        { ok: false, kind: 'not-implemented', binding: 'ecs-fargate', message: 'later' },
      ],
    });
    expect(stored.packages).toEqual([
      { key: 'fixture-db', binding: 'rds-postgres', from: null, to: 'noop', kind: 'noop' },
    ]);
    expect(stored.releaseId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('fails the release path when persist throws a non-collision error', async () => {
    const store = {
      async put() {
        throw new Error('ssm down');
      },
      async get() {
        return undefined;
      },
      async list() {
        return [];
      },
      async supersede() {},
    };
    await expect(
      persistSuccessfulRelease({
        store,
        env: 'staging',
        projectRoot: '/tmp',
        writeCache: false,
        contexts: [{ projectRoot: '/tmp', env: 'staging', component: 'fixture-db' }],
        results: [{ ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop', from: null, to: 'noop' }],
      }),
    ).rejects.toThrow(/ssm down/);
  });

  it('mints a new id when overwrite=false collides', async () => {
    const store = new MemoryReceiptStore();
    await store.put(receipt({ releaseId: 'taken' }));
    const minted = await putReceiptMinting(store, receipt({ releaseId: 'taken' }));
    expect(minted.releaseId).not.toBe('taken');
    expect(await store.get(minted.releaseId)).toBeDefined();
  });
});

describe('rollbackByReleaseId', () => {
  it('writes Y, supersedes X, and fails a second rollback of X', async () => {
    const store = new MemoryReceiptStore();
    const original = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [{ projectRoot: '/tmp', env: 'staging', component: 'fixture-db' }],
      results: [{ ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop', from: null, to: 'noop' }],
    });
    const rolled: string[] = [];
    const next = await rollbackByReleaseId({
      store,
      releaseId: original.releaseId,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [{ projectRoot: '/tmp', env: 'staging', component: 'fixture-db' }],
      rollback: async (ctx) => {
        rolled.push(ctx.component ?? '');
        return { ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop', from: null, to: 'noop' };
      },
    });
    expect(next.undoes).toBe(original.releaseId);
    expect(next.releaseId).not.toBe(original.releaseId);
    expect((await store.get(original.releaseId))?.status).toBe('superseded');
    expect(rolled).toEqual(['fixture-db']);
    await expect(
      rollbackByReleaseId({
        store,
        releaseId: original.releaseId,
        env: 'staging',
        projectRoot: '/tmp',
        writeCache: false,
        contexts: [{ projectRoot: '/tmp', env: 'staging', component: 'fixture-db' }],
        rollback: async () => ({ ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop' }),
      }),
    ).rejects.toThrow(/superseded/);
  });

  it('rolls back a persisted relational no-op via executeRollback without an RDS client', async () => {
    const store = new MemoryReceiptStore();
    const original = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-db', strategyKey: 'infra.db.relational' },
      ],
      results: [{ ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop', from: null, to: 'noop' }],
    });
    const next = await rollbackByReleaseId({
      store,
      releaseId: original.releaseId,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-db', strategyKey: 'infra.db.relational' },
      ],
      rollback: executeRollback,
    });
    expect(next.undoes).toBe(original.releaseId);
    expect(next.packages).toEqual([
      { key: 'fixture-db', binding: 'rds-postgres', from: 'noop', to: 'noop', kind: 'noop' },
    ]);
    expect((await store.get(original.releaseId))?.status).toBe('superseded');
  });

  it('rolls back a persisted document no-op via executeRollback without a DocDB client', async () => {
    const store = new MemoryReceiptStore();
    const original = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-doc', strategyKey: 'infra.db.document' },
      ],
      results: [{ ok: true, kind: 'noop', binding: 'docdb', message: 'noop', from: null, to: 'noop' }],
    });
    const next = await rollbackByReleaseId({
      store,
      releaseId: original.releaseId,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-doc', strategyKey: 'infra.db.document' },
      ],
      rollback: executeRollback,
    });
    expect(next.undoes).toBe(original.releaseId);
    expect(next.packages).toEqual([
      { key: 'fixture-doc', binding: 'docdb', from: 'noop', to: 'noop', kind: 'noop' },
    ]);
    expect((await store.get(original.releaseId))?.status).toBe('superseded');
  });

  it('rolls back a persisted cache no-op via executeRollback without an ElastiCache client', async () => {
    const store = new MemoryReceiptStore();
    const original = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-cache', strategyKey: 'infra.cache.keyvalue' },
      ],
      results: [{ ok: true, kind: 'noop', binding: 'elasticache-redis', message: 'noop', from: null, to: 'noop' }],
    });
    const next = await rollbackByReleaseId({
      store,
      releaseId: original.releaseId,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-cache', strategyKey: 'infra.cache.keyvalue' },
      ],
      rollback: executeRollback,
    });
    expect(next.undoes).toBe(original.releaseId);
    expect(next.packages).toEqual([
      { key: 'fixture-cache', binding: 'elasticache-redis', from: 'noop', to: 'noop', kind: 'noop' },
    ]);
    expect((await store.get(original.releaseId))?.status).toBe('superseded');
  });

  it('rolls back a persisted ecs-fargate released row with a new id and undoes', async () => {
    const store = new MemoryReceiptStore();
    const original = await persistSuccessfulRelease({
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-api', strategyKey: 'infra.container.managed-host' },
      ],
      results: [
        {
          ok: true,
          kind: 'released',
          binding: 'ecs-fargate',
          message: 'ok',
          from: 'arn:td:1',
          to: 'arn:td:2',
        },
      ],
    });
    const next = await rollbackByReleaseId({
      store,
      releaseId: original.releaseId,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [
        { projectRoot: '/tmp', env: 'staging', component: 'fixture-api', strategyKey: 'infra.container.managed-host' },
      ],
      rollback: async (ctx) => {
        expect(ctx.restoreGenerationId).toBe('arn:td:1');
        return {
          ok: true,
          kind: 'released',
          binding: 'ecs-fargate',
          message: 'undone',
          from: 'arn:td:2',
          to: 'arn:td:1',
        };
      },
    });
    expect(next.undoes).toBe(original.releaseId);
    expect(next.packages).toEqual([
      { key: 'fixture-api', binding: 'ecs-fargate', from: 'arn:td:2', to: 'arn:td:1', kind: 'released' },
    ]);
    expect((await store.get(original.releaseId))?.status).toBe('superseded');
  });

  it('fails closed on an unknown id', async () => {
    const store = new MemoryReceiptStore();
    await expect(
      rollbackByReleaseId({
        store,
        releaseId: '00000000-0000-0000-0000-000000000000',
        env: 'staging',
        projectRoot: '/tmp',
        writeCache: false,
        contexts: [],
        rollback: async () => ({ ok: true, kind: 'noop', binding: 'rds-postgres', message: 'noop' }),
      }),
    ).rejects.toThrow(/Unknown --release-id/);
  });

  it('prints history with UNDOES', async () => {
    const table = formatHistoryTable([
      {
        schemaVersion: 1,
        releaseId: '11111111-1111-4111-8111-111111111111',
        env: 'staging',
        createdAt: '2026-08-31T00:00:00.000Z',
        status: 'superseded',
        packages: [{ key: 'fixture-db', binding: 'rds-postgres', from: null, to: 'noop', kind: 'noop' }],
      },
      {
        schemaVersion: 1,
        releaseId: '22222222-2222-4222-8222-222222222222',
        env: 'staging',
        createdAt: '2026-08-31T00:01:00.000Z',
        status: 'deployed',
        undoes: '11111111-1111-4111-8111-111111111111',
        packages: [{ key: 'fixture-db', binding: 'rds-postgres', from: 'noop', to: 'noop', kind: 'noop' }],
      },
    ]);
    expect(table).toMatch(/RELEASE ID/);
    expect(table).toMatch(/11111111-1111-4111-8111-111111111111/);
    expect(table).toMatch(/22222222-2222-4222-8222-222222222222/);
    expect(table).toMatch(/superseded/);
  });
});



describe('receipts are kept per deploy slug', () => {
  const rollbackOk = async () => ({ ok: true as const, kind: 'released' as const, binding: 'ecs-fargate', message: 'ok' });

  it('leaves the unslugged path unchanged and never doubles a separator', () => {
    for (const empty of [undefined, '', '   ', '-', '--', ' - ']) {
      expect(receiptParameterPrefix('proj', 'staging', empty)).toBe('/thonnas/proj/staging/releases/');
      expect(receiptParameterPath('proj', 'staging', 'abc', empty)).toBe('/thonnas/proj/staging/releases/abc');
    }
  });

  it('gives each slug its own path, below the reach of the unslugged list', () => {
    expect(receiptParameterPrefix('proj', 'staging', 'feat1')).toBe('/thonnas/proj/staging/releases/feat1/');
    expect(receiptParameterPath('proj', 'staging', 'abc', 'feat1')).toBe('/thonnas/proj/staging/releases/feat1/abc');
    expect(receiptParameterPath('proj', 'staging', 'abc', '-Feat__1-')).toBe('/thonnas/proj/staging/releases/feat-1/abc');
    expect(receiptParameterPrefix('proj', 'staging', 'feat1')).not.toBe(receiptParameterPrefix('proj', 'staging', 'feat2'));
  });

  it('scopes every SSM call of a slugged store to that slug', async () => {
    const sent: Array<{ name: string; input: Record<string, unknown> }> = [];
    const client = {
      send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: command.constructor.name, input: command.input });
        if (command.constructor.name === 'GetParameterCommand') {
          throw Object.assign(new Error('missing'), { name: 'ParameterNotFound' });
        }
        return { Parameters: [] };
      },
    };
    const store = new SsmReceiptStore({ project: 'proj', env: 'staging', deploySlug: 'feat1', region: 'us-east-1', client: client as never });
    await store.put(receipt({ releaseId: 'abc', deploySlug: 'feat1' }));
    expect(await store.get('abc')).toBeUndefined();
    await store.list();
    expect(sent.map((call) => call.input.Name ?? call.input.Path)).toEqual([
      '/thonnas/proj/staging/releases/feat1/abc',
      '/thonnas/proj/staging/releases/feat1/abc',
      '/thonnas/proj/staging/releases/feat1/',
    ]);
    expect(sent[2].input.Recursive).toBe(false);

    sent.length = 0;
    const plain = new SsmReceiptStore({ project: 'proj', env: 'staging', region: 'us-east-1', client: client as never });
    await plain.list();
    expect(sent[0].input).toMatchObject({ Path: '/thonnas/proj/staging/releases/', Recursive: false });
  });

  it('records the slug on the receipt, and nothing for the unslugged env', async () => {
    const store = new MemoryReceiptStore();
    const base = {
      store,
      env: 'staging',
      projectRoot: '/tmp',
      writeCache: false,
      contexts: [{ projectRoot: '/tmp', env: 'staging', component: 'api-go' }],
      results: [{ ok: true as const, kind: 'released' as const, binding: 'ecs-fargate', message: 'ok', from: 'a', to: 'b' }],
    };
    expect((await persistSuccessfulRelease({ ...base, deploySlug: 'feat1' })).deploySlug).toBe('feat1');
    expect('deploySlug' in (await persistSuccessfulRelease(base))).toBe(false);
  });

  it('refuses to roll back a release id of another slug, in both directions', async () => {
    const store = new MemoryReceiptStore();
    await store.put(receipt({ releaseId: 'slugged', deploySlug: 'feat1' }));
    await store.put(receipt({ releaseId: 'plain' }));
    const rollback = jest.fn(rollbackOk);
    const run = (releaseId: string, deploySlug?: string) =>
      rollbackByReleaseId({ store, releaseId, env: 'staging', deploySlug, projectRoot: '/tmp', contexts: [], rollback, writeCache: false });

    await expect(run('slugged', 'feat2')).rejects.toThrow(/belongs to deploy slug "feat1", not deploy slug "feat2"/);
    await expect(run('slugged', undefined)).rejects.toThrow(/belongs to deploy slug "feat1", not the unslugged env/);
    await expect(run('plain', 'feat1')).rejects.toThrow(/belongs to the unslugged env, not deploy slug "feat1"/);
    expect(rollback).not.toHaveBeenCalled();
    expect((await store.get('slugged'))?.status).toBe('deployed');
  });

  it('rolls back within the same slug and keeps the slug on the new receipt', async () => {
    const store = new MemoryReceiptStore();
    await store.put(
      receipt({
        releaseId: 'slugged',
        deploySlug: 'feat1',
        packages: [{ key: 'api-go', binding: 'ecs-fargate', from: 'a', to: 'b', kind: 'released' }],
      }),
    );
    const next = await rollbackByReleaseId({
      store,
      releaseId: 'slugged',
      env: 'staging',
      deploySlug: 'feat1',
      projectRoot: '/tmp',
      contexts: [{ projectRoot: '/tmp', env: 'staging', deploySlug: 'feat1', component: 'api-go' }],
      rollback: rollbackOk,
      writeCache: false,
    });
    expect(next).toMatchObject({ deploySlug: 'feat1', undoes: 'slugged' });
    expect((await store.get('slugged'))?.status).toBe('superseded');
  });

  it('says where to look when a slugged store has no such release id', async () => {
    await expect(
      rollbackByReleaseId({ store: new MemoryReceiptStore(), releaseId: 'nope', env: 'staging', deploySlug: 'feat1', projectRoot: '/tmp', contexts: [], rollback: rollbackOk, writeCache: false }),
    ).rejects.toThrow(/Unknown --release-id nope for deploy slug "feat1".*--deploy-slug/);
  });
});

