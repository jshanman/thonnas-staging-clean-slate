import { describe, expect, it } from '@jest/globals';
import { removeReceiptsOfDestroyedDeployment } from './receipt-cleanup';
import { MemoryReceiptStore } from './receipt-store.memory';
import { SsmReceiptStore } from './receipt-store.ssm';
import type { ReleaseReceipt } from './receipt';

// @intent Pin when a destroy removes release receipts: only a full, real destroy of a slugged deployment, and never the env's own

const receipt = (releaseId: string): ReleaseReceipt => ({
  schemaVersion: 1,
  releaseId,
  env: 'beta',
  createdAt: '2026-12-01T00:00:00.000Z',
  status: 'deployed',
  packages: [],
});

describe('removeReceiptsOfDestroyedDeployment', () => {
  const filled = async (): Promise<MemoryReceiptStore> => {
    const store = new MemoryReceiptStore();
    await store.put(receipt('a'));
    await store.put(receipt('b'));
    return store;
  };

  it('deletes the receipts of a fully destroyed slugged deployment', async () => {
    const store = await filled();
    const lines: string[] = [];
    const outcome = await removeReceiptsOfDestroyedDeployment({ deploySlug: 'feat1', fullDestroy: true }, async () => store, (m) => lines.push(m));
    expect(outcome).toBe('deleted');
    expect(await store.list()).toEqual([]);
    expect(lines).toEqual(['[destroy] Removed 2 release receipt(s) of deploy slug "feat1".']);
  });

  it('never opens the store for the unslugged env, a filtered destroy or a dry run', async () => {
    let opened = 0;
    const open = async () => {
      opened += 1;
      return new MemoryReceiptStore();
    };
    for (const input of [
      { deploySlug: undefined, fullDestroy: true },
      { deploySlug: '', fullDestroy: true },
      { deploySlug: 'feat1', fullDestroy: false },
      { deploySlug: 'feat1', fullDestroy: true, dryRun: true },
    ]) {
      expect(await removeReceiptsOfDestroyedDeployment(input, open, () => undefined)).toBe('skipped');
    }
    expect(opened).toBe(0);
  });

  it('only warns when the receipts cannot be deleted', async () => {
    const lines: string[] = [];
    const outcome = await removeReceiptsOfDestroyedDeployment(
      { deploySlug: 'feat1', fullDestroy: true },
      async () => ({
        deleteAll: async () => {
          throw new Error('AccessDenied');
        },
      }),
      (m) => lines.push(m),
    );
    expect(outcome).toBe('failed');
    expect(lines[0]).toMatch(/Warning: could not remove the release receipts of deploy slug "feat1" \(AccessDenied\)/);
  });
});

describe('SsmReceiptStore.deleteAll', () => {
  type Sent = { name: string; input: Record<string, unknown> };
  const fakeClient = (pages: string[][]) => {
    const sent: Sent[] = [];
    let page = 0;
    const client = {
      send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        sent.push({ name: command.constructor.name, input: command.input });
        if (command.constructor.name !== 'GetParametersByPathCommand') return {};
        const names = pages[page] ?? [];
        page += 1;
        return { Parameters: names.map((Name) => ({ Name, Value: '{}' })), NextToken: page < pages.length ? `t${page}` : undefined };
      },
    };
    return { sent, client };
  };

  it('deletes only the names under the slug path, ten at a time, across pages', async () => {
    const prefix = '/thonnas/proj/beta/releases/feat1/';
    const first = Array.from({ length: 10 }, (_, i) => `${prefix}r${i}`);
    const second = [`${prefix}r10`, `${prefix}r11`, '/thonnas/proj/beta/releases/other'];
    const { sent, client } = fakeClient([first, second]);
    const store = new SsmReceiptStore({ project: 'proj', env: 'beta', deploySlug: 'feat1', region: 'us-east-1', client: client as never });
    expect(await store.deleteAll()).toBe(12);
    const lists = sent.filter((call) => call.name === 'GetParametersByPathCommand');
    expect(lists.map((call) => call.input)).toEqual([
      { Path: prefix, Recursive: false, NextToken: undefined },
      { Path: prefix, Recursive: false, NextToken: 't1' },
    ]);
    const deletes = sent.filter((call) => call.name === 'DeleteParametersCommand').map((call) => call.input.Names);
    expect(deletes).toEqual([first, [`${prefix}r10`, `${prefix}r11`]]);
  });

  it('sends no delete when the slug has no receipts', async () => {
    const { sent, client } = fakeClient([[]]);
    const store = new SsmReceiptStore({ project: 'proj', env: 'beta', deploySlug: 'feat1', region: 'us-east-1', client: client as never });
    expect(await store.deleteAll()).toBe(0);
    expect(sent.map((call) => call.name)).toEqual(['GetParametersByPathCommand']);
  });

  it('refuses without a deploy slug and sends nothing', async () => {
    for (const deploySlug of [undefined, '', '  ', '--']) {
      const { sent, client } = fakeClient([['/thonnas/proj/beta/releases/r1']]);
      const store = new SsmReceiptStore({ project: 'proj', env: 'beta', deploySlug, region: 'us-east-1', client: client as never });
      await expect(store.deleteAll()).rejects.toThrow(/Refusing to delete release receipts without a deploy slug/);
      expect(sent).toEqual([]);
    }
  });
});

