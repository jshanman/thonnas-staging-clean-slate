import { ObjectId } from '@mikro-orm/mongodb';
import { UsersService } from './users.service';
import { USER_EVENTS } from './events/user.events';

function build(changed: number) {
  const repo = { nativeUpdate: jest.fn().mockResolvedValue(changed) };
  const events = { publish: jest.fn().mockResolvedValue(undefined) };
  const metrics = { recordCounter: jest.fn(), addEvent: jest.fn() };
  const service = new UsersService(repo as never, events as never, metrics as never);
  return { service, repo, events, metrics };
}

describe('UsersService.markEmailVerified', () => {
  const id = new ObjectId().toHexString();
  const now = new Date('2026-11-13T10:00:00.000Z');

  it('flips the flag with one conditional update and publishes user.email_verified once', async () => {
    const { service, repo, events, metrics } = build(1);
    await expect(service.markEmailVerified(id, 'person@example.com', now)).resolves.toBe(true);
    const [filter, update] = repo.nativeUpdate.mock.calls[0];
    expect(filter._id.toHexString()).toBe(id);
    expect(filter.isEmailVerified).toBe(false);
    expect(update).toEqual({ isEmailVerified: true, emailVerifiedAt: now });
    expect(events.publish).toHaveBeenCalledTimes(1);
    expect(events.publish.mock.calls[0][0]).toMatchObject({
      aggregateId: id,
      eventType: USER_EVENTS.EMAIL_VERIFIED,
      payload: { userId: id, email: 'person@example.com' },
    });
    expect(metrics.recordCounter).toHaveBeenCalledWith(USER_EVENTS.EMAIL_VERIFIED, 1, { aggregate_id: id });
  });

  it('publishes only after the database write', async () => {
    const { service, repo, events } = build(1);
    await service.markEmailVerified(id, 'person@example.com', now);
    expect(repo.nativeUpdate.mock.invocationCallOrder[0]).toBeLessThan(events.publish.mock.invocationCallOrder[0]);
  });

  it('still answers true when the event cannot be published (the address is verified; no 500)', async () => {
    const { service, events, metrics } = build(1);
    events.publish.mockRejectedValueOnce(new Error('broker down'));
    await expect(service.markEmailVerified(id, 'person@example.com', now)).resolves.toBe(true);
    expect(metrics.recordCounter).toHaveBeenCalledWith('user.email_verified.publish_failed', 1, { aggregate_id: id });
  });

  it('publishes nothing when the address was already verified', async () => {
    const { service, events } = build(0);
    await expect(service.markEmailVerified(id, 'person@example.com', now)).resolves.toBe(false);
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('two clicks at once publish once', async () => {
    const { service, repo, events } = build(1);
    repo.nativeUpdate.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const results = await Promise.all([
      service.markEmailVerified(id, 'person@example.com'),
      service.markEmailVerified(id, 'person@example.com'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(events.publish).toHaveBeenCalledTimes(1);
  });
});

