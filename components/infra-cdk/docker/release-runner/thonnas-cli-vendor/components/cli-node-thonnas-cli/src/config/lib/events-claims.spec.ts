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
});

