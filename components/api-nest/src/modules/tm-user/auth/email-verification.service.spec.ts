import { ObjectId } from '@mikro-orm/mongodb';
import {
  EMAIL_VERIFICATION_TOKEN_LENGTH,
  EmailVerificationService,
} from './email-verification.service';

const NOW = new Date('2026-11-13T10:00:00.000Z');

function build(config: Record<string, unknown> = {}) {
  const users = {
    nativeUpdate: jest.fn().mockResolvedValue(1),
    findOne: jest.fn(),
  };
  const configService = { get: (key: string, fallback?: unknown) => (key in config ? config[key] : fallback) };
  return { service: new EmailVerificationService(users as never, configService as never), users };
}

describe('EmailVerificationService', () => {
  it('makes a 32 byte token (43 base64url characters) and stores only its SHA-256 hash', () => {
    const { service } = build();
    const issued = service.generate(NOW);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(issued.token).toHaveLength(EMAIL_VERIFICATION_TOKEN_LENGTH);
    expect(issued.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(issued.tokenHash).toBe(service.hashToken(issued.token));
    expect(issued.tokenHash).not.toContain(issued.token);
  });

  it('never repeats a token', () => {
    const { service } = build();
    const tokens = new Set(Array.from({ length: 50 }, () => service.generate(NOW).token));
    expect(tokens.size).toBe(50);
  });

  it('expires after 24 hours by default and honours the config value', () => {
    expect(build().service.generate(NOW).expiresAt.toISOString()).toBe('2026-11-14T10:00:00.000Z');
    const twelve = build({ 'tm-user.emailVerification.tokenExpirationHours': 12 });
    expect(twelve.service.generate(NOW).expiresAt.toISOString()).toBe('2026-11-13T22:00:00.000Z');
    const bad = build({ 'tm-user.emailVerification.tokenExpirationHours': 'soon' });
    expect(bad.service.generate(NOW).expiresAt.toISOString()).toBe('2026-11-14T10:00:00.000Z');
  });

  it('matches only the right token, and never an empty stored hash', () => {
    const { service } = build();
    const { token, tokenHash } = service.generate(NOW);
    expect(service.matches(token, tokenHash)).toBe(true);
    expect(service.matches(`${token}x`, tokenHash)).toBe(false);
    expect(service.matches(token, undefined)).toBe(false);
    expect(service.matches(token, '')).toBe(false);
    expect(service.matches(token, tokenHash.slice(0, 10))).toBe(false);
  });

  it('treats a missing or past expiry as expired', () => {
    const { service } = build();
    expect(service.isExpired(undefined, NOW)).toBe(true);
    expect(service.isExpired(new Date(NOW.getTime() - 1), NOW)).toBe(true);
    expect(service.isExpired(new Date(NOW.getTime()), NOW)).toBe(true);
    expect(service.isExpired(new Date(NOW.getTime() + 1), NOW)).toBe(false);
  });

  it('issue replaces the stored hash and expiry in one update, so the old link dies', async () => {
    const { service, users } = build();
    const id = new ObjectId().toHexString();
    const first = await service.issue(id, NOW);
    const second = await service.issue(id, NOW);
    expect(users.nativeUpdate).toHaveBeenCalledTimes(2);
    const [filter, update] = users.nativeUpdate.mock.calls[1];
    expect(filter._id.toHexString()).toBe(id);
    expect(update).toEqual({
      emailVerificationTokenHash: second.tokenHash,
      emailVerificationExpiresAt: second.expiresAt,
    });
    expect(second.tokenHash).not.toBe(first.tokenHash);
    expect(JSON.stringify(update)).not.toContain(second.token);
  });

  it('finds a user by token and rejects a hash mismatch', async () => {
    const { service, users } = build();
    const { token, tokenHash } = service.generate(NOW);
    users.findOne.mockResolvedValueOnce({ emailVerificationTokenHash: tokenHash });
    await expect(service.findByToken(token)).resolves.toEqual({ emailVerificationTokenHash: tokenHash });
    expect(users.findOne).toHaveBeenCalledWith({ emailVerificationTokenHash: tokenHash, deletedAt: null });
    users.findOne.mockResolvedValueOnce(null);
    await expect(service.findByToken('nope')).resolves.toBeNull();
    users.findOne.mockResolvedValueOnce({ emailVerificationTokenHash: 'other' });
    await expect(service.findByToken(token)).resolves.toBeNull();
  });
});

