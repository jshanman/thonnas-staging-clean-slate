import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  collectEventClaims,
  missingPublisherWarnings,
  validateEventsFile,
} from './events-claims';

describe('events claims', () => {
  it('rejects a public publish that collides with a reserved catalog domain but is not a real id', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-pub-'));
    const file = path.join(dir, 'thonnas-events.json');
    await fs.writeFile(file, JSON.stringify({ publishes: ['user.not_a_real_event'] }), 'utf8');
    await expect(validateEventsFile(file)).rejects.toThrow(/not a catalog id/);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('allows a publish/subscribe whose domain is not reserved by the shared catalog', async () => {
    // @intent "package" is not a domain the shared catalog owns (only "user"/"commerce" today) --
    // a project-local module can freely publish/subscribe its own domain's events without
    // registering them centrally, as long as it doesn't collide with a reserved domain
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-custom-domain-'));
    const file = path.join(dir, 'thonnas-events.json');
    await fs.writeFile(
      file,
      JSON.stringify({
        publishes: ['package.listed', 'package.unlisted'],
        subscribes: [
          { consumerId: 'package-listing-index', events: ['package.listed', 'package.unlisted'] },
        ],
      }),
      'utf8',
    );
    await expect(validateEventsFile(file)).resolves.toBeDefined();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('still rejects a subscribe that collides with a reserved catalog domain but is not a real id', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-sub-reserved-'));
    const file = path.join(dir, 'thonnas-events.json');
    await fs.writeFile(
      file,
      JSON.stringify({
        subscribes: [{ consumerId: 'some-consumer', events: ['commerce.not_a_real_event'] }],
      }),
      'utf8',
    );
    await expect(validateEventsFile(file)).rejects.toThrow(/not a catalog id/);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('allows private non-catalog publish', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-priv-'));
    const file = path.join(dir, 'thonnas-events.json');
    await fs.writeFile(
      file,
      JSON.stringify({ publishes: [{ id: 'internal.foo', visibility: 'private' }] }),
      'utf8',
    );
    await expect(validateEventsFile(file)).resolves.toBeDefined();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('warns when a subscription has no publisher', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'events-warn-'));
    const file = path.join(dir, 'thonnas-events.json');
    const publishes = ['user.registered'];
    const events = ['commerce.entitlement.granted'];
    await fs.writeFile(
      file,
      JSON.stringify({
        publishes: [...publishes],
        subscribes: [{ consumerId: 'tm-user-entitlements', events: [...events] }],
      }),
      'utf8',
    );
    const claims = await collectEventClaims(dir);
    const warnings = missingPublisherWarnings(claims);
    expect(warnings.some((w) => w.includes('commerce.entitlement.granted'))).toBe(true);
    expect(warnings.some((w) => w.includes('warning only'))).toBe(true);
    await fs.rm(dir, { recursive: true, force: true });
  });

  // @intent Write thonnas-events.json files into per-module subdirs of a temp project
  async function writeManifests(prefix: string, manifests: Record<string, unknown>[]): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    for (const [i, manifest] of manifests.entries()) {
      await fs.mkdir(path.join(dir, `m${i}`), { recursive: true });
      await fs.writeFile(path.join(dir, `m${i}`, 'thonnas-events.json'), JSON.stringify(manifest), 'utf8');
    }
    return dir;
  }

  it('merges a consumerId shared across two manifest files', async () => {
    const dir = await writeManifests('events-shared-', [
      { subscribes: [{ consumerId: 'shared-index', events: ['package.listed'] }] },
      { subscribes: [{ consumerId: 'shared-index', events: ['package.unlisted', 'package.listed'] }] },
    ]);
    const claims = await collectEventClaims(dir);
    expect(claims).toHaveLength(2);
    const events = new Set(claims.flatMap((c) => (c.data.subscribes ?? []).flatMap((s) => s.events)));
    expect([...events].sort()).toEqual(['package.listed', 'package.unlisted']);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('refuses a conflicting binding for the same event under a shared consumerId, naming both files', async () => {
    const dir = await writeManifests('events-conflict-', [
      { subscribes: [{ consumerId: 'shared-index', events: ['package.listed'] }] },
      {
        subscribes: [
          {
            consumerId: 'shared-index',
            events: ['package.listed'],
            filter: { eventType: ['package.listed'] },
          },
        ],
      },
    ]);
    const error = await collectEventClaims(dir).then(
      () => undefined,
      (e: Error) => e,
    );
    expect(error?.message).toMatch(/Conflicting binding for event "package.listed"/);
    expect(error?.message).toContain(path.join('m0', 'thonnas-events.json'));
    expect(error?.message).toContain(path.join('m1', 'thonnas-events.json'));
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('still refuses the same consumerId declared twice inside one file', async () => {
    const dir = await writeManifests('events-dup-in-file-', [
      {
        subscribes: [
          { consumerId: 'dup', events: ['package.listed'] },
          { consumerId: 'dup', events: ['package.unlisted'] },
        ],
      },
    ]);
    await expect(collectEventClaims(dir)).rejects.toThrow(/Duplicate consumerId "dup" within/);
    await fs.rm(dir, { recursive: true, force: true });
  });
});

