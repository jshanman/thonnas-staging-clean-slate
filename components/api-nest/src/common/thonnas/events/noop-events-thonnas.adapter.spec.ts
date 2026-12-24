import { NoopEventsThonnasAdapter } from './noop-events-thonnas.adapter';

describe('NoopEventsThonnasAdapter', () => {
  it('should resolve publish without throwing', async () => {
    const adapter = new NoopEventsThonnasAdapter();
    await expect(
      adapter.publish({
        eventType: 'test',
        aggregateId: 'a1',
        payload: {},
        occurredAt: new Date().toISOString(),
      }),
    ).resolves.toBeUndefined();
  });
});

