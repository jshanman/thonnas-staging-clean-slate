import { ObjectId } from '@mikro-orm/mongodb';
import { EmailVerificationService } from './email-verification.service';

const NOW = new Date('2026-11-13T10:00:00.000Z');

function build(matched: number, user: Record<string, unknown> | null = null) {
  const collection = { updateOne: jest.fn().mockResolvedValue({ matchedCount: matched }) };
  const em = {
    getMetadata: () => ({ get: () => ({ collection: 'users' }) }),
    getConnection: () => ({ getCollection: () => collection }),
  };
  const users = { getEntityManager: () => em, findOne: jest.fn().mockResolvedValue(user), nativeUpdate: jest.fn() };
  const service = new EmailVerificationService(users as never, { get: (_k: string, d?: unknown) => d } as never);
  return { service, collection, users };
}

describe('EmailVerificationService.reserveSend', () => {
  const id = new ObjectId().toHexString();

  it('counts the send with ONE conditional update (filter holds the limit, no prior read)', async () => {
    const { service, collection, users } = build(1);
    await expect(service.reserveSend(id, NOW)).resolves.toEqual({ allowed: true });
    expect(collection.updateOne).toHaveBeenCalledTimes(1);
    expect(users.findOne).not.toHaveBeenCalled();
    const [filter, pipeline] = collection.updateOne.mock.calls[0];
    expect(filter.isEmailVerified).toBe(false);
    expect(filter.$expr.$or).toHaveLength(2);
    expect(JSON.stringify(filter.$expr)).toContain('3'); // the limit
    expect(Array.isArray(pipeline)).toBe(true);
    expect(pipeline[0].$set).toHaveProperty('emailVerificationSentCount');
    expect(pipeline[0].$set).toHaveProperty('emailVerificationWindowStart');
  });

  it('refuses when nothing matched and tells how long to wait for the window to end', async () => {
    const started = new Date(NOW.getTime() - 20 * 60_000); // 20 minutes ago
    const { service } = build(0, { emailVerificationWindowStart: started });
    await expect(service.reserveSend(id, NOW)).resolves.toEqual({ allowed: false, retryAfterSeconds: 40 * 60 });
  });

  it('never answers a wait below one second', async () => {
    const started = new Date(NOW.getTime() - 3_600_000 + 100);
    const { service } = build(0, { emailVerificationWindowStart: started });
    await expect(service.reserveSend(id, NOW)).resolves.toEqual({ allowed: false, retryAfterSeconds: 1 });
  });
});

