import { NotFoundException } from '@nestjs/common';
import { ObjectId } from '@mikro-orm/mongodb';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import * as bcrypt from 'bcrypt';
import { RegisterDto } from './auth/dto/register.dto';
import { USER_EVENTS } from './events/user.events';
import { PERSONAL_ATTRIBUTE_KEYS, TOMBSTONE_EMAIL_DOMAIN, isTombstoneEmail, softDeletePipeline, tombstoneEmail } from './user-soft-delete';
import { fullUser, INSTANT, SYNTHETIC_PERSONAL_KEYS, SyntheticKeyService, World, type ServiceClass } from './user-soft-delete.test-support';
import type { UsersCollectionStub } from './user-attributes.test-support';
import { User } from './user.entity';
import { UsersService } from './users.service';

/**
 * Rule table for the soft delete of a user (identity.user.lifecycle, AC-3.7). Full text: docs/user-soft-delete.md.
 *
 * rule  | what it says                                                                   | mutant (negative case, title ends with the tag)
 * [D1]  | email becomes deleted-<id>@deleted.invalid; nobody can register that domain     | keeps the email
 * [D2]  | first name removed                                                              | keeps the first name
 * [D3]  | password hash and salt replaced by random unusable values                       | keeps the password material
 * [D4]  | the five email-verification fields cleared, isEmailVerified false              | keeps a verification field
 * [D5]  | personal attribute keys removed (PERSONAL_ATTRIBUTE_KEYS)                       | keeps a personal key
 * [D6]  | other attribute keys and namespaces kept                                        | drops every attribute
 * [D7]  | roles emptied in the record                                                     | keeps roles
 * [D8]  | the user's password-reset tokens deleted; a repeat delete re-runs that          | keeps reset tokens
 * [D9]  | deletedAt set once from one instant; id and createdAt kept; version bumped; allowlist | no version bump; hard delete
 * [D10] | event after the write with exactly { userId, deletedAt }                        | event carries the email; event before the write
 * [D11] | repeat delete is a no-op (no event, first deletedAt kept); unknown id is 404     | second event on repeat
 * [D12] | hidden from findById, findByEmail and the list                                  | findById, findByEmail, list not hidden
 * [D13] | login, refresh, reset, resend, verify, change-password and role writes refuse   | refresh token for a deleted user
 * [D14] | the attributes provider reads a deleted user as unknown                         | provider reads the tombstone
 * [D15] | late writers cannot write personal data to a tombstone                          | late writer writes
 */

type Violations = string[];
type Check = (w: World) => Promise<Violations>;

const THE_EMAIL = 'pat@example.com';
const raise = async (p: Promise<unknown>): Promise<{ name?: string; message?: string } | undefined> =>
  p.then(
    () => undefined,
    (e: { constructor: { name: string }; message?: string }) => ({ name: e.constructor.name, message: e.message }),
  );
// structuredClone inside jest returns a Date of another realm, so `instanceof Date` is not reliable here
const isDate = (v: unknown): v is Date => Object.prototype.toString.call(v) === '[object Date]';
const del = (w: World) => w.svc.adminDeleteUser(w.id);
const text = (value: unknown): string => JSON.stringify(value);
const keysOf = (doc: Record<string, unknown>) => Object.keys(doc).sort();
const ALLOWED_TOP_LEVEL = [
  '_id', 'attributes', 'createdAt', 'deletedAt', 'email', 'isEmailVerified', 'passwordHash', 'roles', 'salt', 'updatedAt', 'version',
].sort();

function tag(rule: string, problems: string[]): Violations {
  return problems.map((p) => `[${rule}] ${p}`);
}

const CHECKS: Record<string, Check> = {
  D1: async (w) => {
    const p: string[] = [];
    const other = w.seedOther();
    await del(w);
    await w.svc.adminDeleteUser(other);
    if (w.doc().email !== tombstoneEmail(w.id)) p.push(`email is ${String(w.doc().email)}`);
    if (w.doc().email === (w.stub.docs.get(other) as { email: string }).email) p.push('two tombstones share one email');
    if (!isTombstoneEmail(String(w.doc().email))) p.push('tombstone is not in the reserved domain');
    const dto = plainToInstance(RegisterDto, {
      email: `deleted-1@${TOMBSTONE_EMAIL_DOMAIN}`, password: 'Passw0rd!x', confirmPassword: 'Passw0rd!x', termsAccepted: true,
    });
    if (validateSync(dto).length === 0) p.push('registering a tombstone address is accepted');
    const ok = plainToInstance(RegisterDto, { email: THE_EMAIL, password: 'Passw0rd!x', confirmPassword: 'Passw0rd!x', termsAccepted: true });
    if (validateSync(ok).length !== 0) p.push('an ordinary address is refused');
    return tag('D1', p);
  },
  D2: async (w) => {
    await del(w);
    const p: string[] = [];
    if ('firstName' in w.doc()) p.push('firstName is still stored');
    if (text(w.doc()).includes('Pat')) p.push('the name "Pat" is still somewhere in the record');
    return tag('D2', p);
  },
  D3: async (w) => {
    const before = { ...w.doc() };
    const other = w.seedOther();
    await del(w);
    await w.svc.adminDeleteUser(other);
    const p: string[] = [];
    const after = w.doc();
    if (after.passwordHash === before.passwordHash) p.push('password hash kept');
    if (after.salt === before.salt) p.push('salt kept');
    if (typeof after.passwordHash !== 'string' || after.passwordHash === '') p.push('no replacement hash (the entity requires one)');
    if (typeof after.passwordHash === 'string' && (await bcrypt.compare('Passw0rd!x', after.passwordHash))) p.push('a password matches');
    const second = w.stub.docs.get(other) as { passwordHash: string; salt: string };
    if (second.passwordHash === after.passwordHash || second.salt === after.salt) p.push('two tombstones share random values');
    return tag('D3', p);
  },
  D4: async (w) => {
    await del(w);
    const p: string[] = [];
    for (const f of ['emailVerificationTokenHash', 'emailVerificationExpiresAt', 'emailVerifiedAt', 'emailVerificationSentCount', 'emailVerificationWindowStart']) {
      if (f in w.doc()) p.push(`${f} kept`);
    }
    if (w.doc().isEmailVerified !== false) p.push('isEmailVerified is not false');
    return tag('D4', p);
  },
  D5: async (w) => {
    const p: string[] = [];
    for (const { namespace, key } of SYNTHETIC_PERSONAL_KEYS) {
      const id = w.seedOther({ attributes: { [namespace]: { [key]: 'personal', keep: 'x' } } });
      await w.svc.adminDeleteUser(id);
      const bag = ((w.stub.docs.get(id) as { attributes: Record<string, Record<string, unknown>> }).attributes ?? {})[namespace] ?? {};
      if (key in bag) p.push(`${namespace}.${key} kept`);
      if (bag.keep !== 'x') p.push(`${namespace}.keep lost with ${key}`);
    }
    await del(w);
    const profile = (w.doc().attributes as Record<string, Record<string, unknown>>)?.profile ?? {};
    if ('nickname' in profile) p.push('profile.nickname kept');
    if (profile.theme !== 'dark') p.push('profile.theme lost with the personal key');
    return tag('D5', p);
  },
  D6: async (w) => {
    const p: string[] = [];
    const before = structuredClone(w.doc().attributes) as Record<string, Record<string, unknown>>;
    await del(w);
    const after = w.doc().attributes as Record<string, Record<string, unknown>> | undefined;
    for (const ns of ['marketplace-identity', 'attribution']) {
      if (text(after?.[ns]) !== text(before[ns])) p.push(`${ns} changed`);
    }
    for (const k of ['grants', 'sources', 'withdrawn']) {
      if (text(after?.sample?.[k]) !== text(before.sample[k])) p.push(`sample.${k} changed`);
    }
    const shapes: Array<[string, unknown]> = [['missing', undefined], ['null', null], ['a string', 'x']];
    for (const [label, value] of shapes) {
      const id = w.seedOther();
      const doc = w.stub.docs.get(id) as Record<string, unknown>;
      if (value === undefined) delete doc.attributes;
      else doc.attributes = value;
      await w.svc.adminDeleteUser(id);
      const stored = w.stub.docs.get(id) as Record<string, unknown>;
      if (value === undefined ? 'attributes' in stored : stored.attributes !== value) p.push(`attributes ${label} did not stay as it was`);
    }
    const odd = w.seedOther({ attributes: { scalar: 5, sample: { keep: 1 } } });
    await w.svc.adminDeleteUser(odd);
    const oddAttrs = (w.stub.docs.get(odd) as { attributes: Record<string, unknown> }).attributes;
    if (oddAttrs.scalar !== 5) p.push('a namespace that is not an object was changed');
    return tag('D6', p);
  },
  D7: async (w) => {
    await del(w);
    return tag('D7', text(w.doc().roles) === '{}' ? [] : [`roles are ${text(w.doc().roles)}`]);
  },
  D8: async (w) => {
    const p: string[] = [];
    const other = w.seedOther();
    w.tokens.rows.push({ userId: w.id, token: 't1' }, { userId: w.id, token: 't2' }, { userId: other, token: 't3' });
    await del(w);
    if (w.tokens.rows.some((r) => r.userId === w.id)) p.push('reset tokens of the user kept');
    if (!w.tokens.rows.some((r) => r.userId === other)) p.push('another user lost a token');
    w.tokens.rows.push({ userId: w.id, token: 't4' });
    await del(w);
    if (w.tokens.rows.some((r) => r.userId === w.id)) p.push('a repeat delete did not remove a leftover token');
    return tag('D8', p);
  },
  D9: async (w) => {
    const p: string[] = [];
    const before = w.doc();
    const createdAt = before.createdAt;
    await del(w);
    const d = w.doc();
    if (!isDate(d.deletedAt) || d.deletedAt.getTime() !== INSTANT.getTime()) p.push('deletedAt is not the injected instant');
    if (String(d._id) !== w.id) p.push('id changed');
    if (!w.stub.docs.has(w.id)) p.push('the record is gone (hard delete)');
    if (text(d.createdAt) !== text(createdAt)) p.push('createdAt changed');
    if (d.version !== 4) p.push(`version is ${String(d.version)}, expected 4`);
    if (!isDate(d.updatedAt) || d.updatedAt.getTime() !== INSTANT.getTime()) p.push('updatedAt not set');
    if (text(keysOf(d)) !== text(ALLOWED_TOP_LEVEL)) p.push(`stored fields are ${keysOf(d).join(',')}`);
    return tag('D9', p);
  },
  D10: async (w) => {
    const p: string[] = [];
    let atPublish: unknown = 'not published';
    w.events.beforePublish = () => {
      atPublish = (w.stub.docs.get(w.id) as Record<string, unknown> | undefined)?.deletedAt;
    };
    await del(w);
    if (w.events.envelopes.length !== 1) return tag('D10', [`${w.events.envelopes.length} events published`]);
    const e = w.events.envelopes[0] as unknown as { eventType: string; aggregateId: string; payload: Record<string, unknown> };
    if (e.eventType !== USER_EVENTS.DELETED) p.push(`event type ${e.eventType}`);
    if (e.aggregateId !== w.id) p.push('aggregate id is not the user id');
    if (text(Object.keys(e.payload).sort()) !== text(['deletedAt', 'userId'])) p.push(`payload keys ${Object.keys(e.payload).join(',')}`);
    if (e.payload.userId !== w.id || e.payload.deletedAt !== INSTANT.toISOString()) p.push('payload values are wrong');
    if (text(e).includes(THE_EMAIL) || text(e).includes('Pat')) p.push('the event carries personal data');
    if (!isDate(atPublish)) p.push('the event was published before the write');
    if (w.metrics.recordCounter.mock.calls.filter((c) => c[0] === USER_EVENTS.DELETED).length !== 1) p.push('metric not counted once');
    return tag('D10', p);
  },
  D11: async (w) => {
    const p: string[] = [];
    await del(w);
    const first = text(w.doc());
    (w.svc as unknown as { now: () => Date }).now = () => new Date(INSTANT.getTime() + 60_000);
    const again = await raise(del(w));
    if (again) p.push(`a repeat delete threw ${again.name}`);
    if (w.events.envelopes.length !== 1) p.push(`${w.events.envelopes.length} events after a repeat`);
    if (text(w.doc()) !== first) p.push('a repeat delete changed the record');
    const unknown = await raise(w.svc.adminDeleteUser(new ObjectId().toHexString()));
    if (unknown?.name !== 'NotFoundException') p.push(`an unknown id gave ${unknown?.name ?? 'success'}`);
    if (w.events.envelopes.length !== 1) p.push('an unknown id published an event');
    return tag('D11', p);
  },
  D12: async (w) => {
    const p: string[] = [];
    const other = w.seedOther();
    await del(w);
    if ((await raise(w.svc.findById(w.id)))?.name !== 'NotFoundException') p.push('findById returns a deleted user');
    if ((await w.svc.findByEmail(tombstoneEmail(w.id))) !== null) p.push('findByEmail finds the tombstone');
    const list = (await w.svc.getAllUsers()).map((u) => String(u._id));
    if (list.includes(w.id)) p.push('the list holds a deleted user');
    if (!list.includes(other)) p.push('the list lost a live user');
    if ((await raise(w.svc.findById(other))) !== undefined) p.push('findById of a live user failed');
    return tag('D12', p);
  },
  D13: async (w) => {
    const p: string[] = [];
    const auth = w.auth();
    const token = 'abc';
    w.resetRows.push({ token, userId: w.id, isUsed: false, expiresAt: new Date(Date.now() + 3_600_000) });
    await del(w);
    const refused = async (label: string, run: Promise<unknown>, expected?: string) => {
      const r = await raise(run);
      if (!r) p.push(`${label} succeeded`);
      else if (expected && r.name !== expected) p.push(`${label} gave ${r.name}, expected ${expected}`);
    };
    await refused('login with the old address', auth.login({ username: THE_EMAIL, email: THE_EMAIL, password: 'Passw0rd!x' } as never), 'UnauthorizedException');
    await refused('login with the tombstone address', auth.login({ username: tombstoneEmail(w.id), email: tombstoneEmail(w.id), password: 'x' } as never), 'UnauthorizedException');
    await refused('refresh', auth.refreshToken({ refreshToken: 'r' } as never), 'UnauthorizedException');
    await refused('reset with a token that is still there', auth.resetPassword({ token, password: 'Passw0rd!x', confirmPassword: 'Passw0rd!x' } as never), 'BadRequestException');
    await refused('reset with a removed token', auth.resetPassword({ token: 'gone', password: 'Passw0rd!x', confirmPassword: 'Passw0rd!x' } as never), 'BadRequestException');
    await refused('resend verification', auth.resendVerification(w.id), 'NotFoundException');
    await refused('change password', auth.changePassword(w.id, { currentPassword: 'x', newPassword: 'Passw0rd!xy' } as never), 'NotFoundException');
    await refused('verify email with the old token', auth.verifyEmail({ token: 'a'.repeat(43) } as never), 'BadRequestException');
    await refused('update user', w.svc.updateUser(w.id, { firstName: 'X' } as never, { userId: w.id } as never), 'NotFoundException');
    await refused('admin update (role grant)', w.svc.adminUpdateUser(w.id, { roles: ['user'] } as never), 'NotFoundException');
    await refused('update password', w.svc.updatePassword(w.id, 'h', 's'), 'NotFoundException');
    // a live-looking verification hash on the tombstone must still not verify it (the filter, not the removed hash, refuses)
    const known = 'k'.repeat(43);
    Object.assign(w.doc(), { emailVerificationTokenHash: w.verification().hashToken(known), emailVerificationExpiresAt: new Date(Date.now() + 3_600_000), isEmailVerified: false });
    await refused('verify email with a hash planted on the tombstone', auth.verifyEmail({ token: known } as never), 'BadRequestException');
    delete w.doc().emailVerificationTokenHash;
    delete w.doc().emailVerificationExpiresAt;
    w.doc().isEmailVerified = false;
    if (await w.svc.markEmailVerified(w.id, THE_EMAIL)) p.push('markEmailVerified verified a deleted user');
    if (auth.signed.length > 0) p.push('a token was minted for a deleted user');
    return tag('D13', p);
  },
  D14: async (w) => {
    const p: string[] = [];
    const attrs = w.attributes();
    await del(w);
    const before = text(w.doc());
    if (text(await attrs.getNamespace(w.id, 'attribution')) !== '{}') p.push('getNamespace reads the tombstone');
    if ((await attrs.get(w.id, 'attribution', 'code')) !== undefined) p.push('get reads the tombstone');
    const code = async (run: Promise<unknown>) => ((await raise(run)) as { message?: string } | undefined)?.message ?? 'no error';
    for (const [label, run] of [
      ['patch', attrs.patch(w.id, 'attribution', { late: 'x' })],
      ['patchIfAbsent', attrs.patchIfAbsent(w.id, 'attribution', { late: 'x' })],
      ['deleteKey', attrs.deleteKey(w.id, 'attribution', 'code')],
    ] as const) {
      if (!(await code(run)).startsWith('user not found')) p.push(`${label} did not refuse with user_not_found`);
    }
    if (text(w.doc()) !== before) p.push('the tombstone changed');
    return tag('D14', p);
  },
  D15: async (w) => {
    const p: string[] = [];
    const verification = w.verification();
    await del(w);
    const before = text(w.doc());
    const eventsAfterDelete = w.events.envelopes.length;
    await verification.issue(w.id);
    if (text(w.doc()) !== before) p.push('issue wrote a verification token to the tombstone');
    const slot = await verification.reserveSend(w.id);
    if (slot.allowed) p.push('reserveSend counted a send for the tombstone');
    // marketplace-only writer (the generic module has no such method): checked where it exists
    const namespaceWriter = (w.svc as unknown as { updateUserAttributeNamespace?: (id: string, ns: string, v: object) => Promise<unknown> })
      .updateUserAttributeNamespace;
    if (namespaceWriter) {
      const ns = await raise(namespaceWriter.call(w.svc, w.id, 'marketplace-identity', { budget: {} }));
      if (ns?.name !== 'NotFoundException') p.push(`updateUserAttributeNamespace gave ${ns?.name ?? 'success'}`);
    }
    if (text(w.doc()) !== before) p.push('the tombstone changed');
    // a delete that lands after the lookup: every raw update matches nothing, so the writer must not report success
    if (namespaceWriter) {
      const fresh = new World();
      const lookup = jest.spyOn(fresh.svc, 'findById').mockResolvedValue({ _id: new ObjectId(fresh.id), attributes: {} } as never);
      fresh.stub.updateOne = jest.fn(async () => ({ matchedCount: 0 })) as never;
      const raced = await raise((fresh.svc as unknown as { updateUserAttributeNamespace(i: string, n: string, v: object): Promise<unknown> }).updateUserAttributeNamespace(fresh.id, 'marketplace-identity', { budget: {} }));
      lookup.mockRestore();
      if (raced?.name !== 'NotFoundException') p.push(`a write after a racing delete gave ${raced?.name ?? 'success'}`);
    }
    return tag('D15', p);
  },
};

// ---- mutants: each breaks one step, and only its own rule's check may find it ----

type PipelineEdit = (fields: Record<string, unknown>) => void;
function pipelineMutant(edit: PipelineEdit): ServiceClass {
  return class extends SyntheticKeyService {
    protected deletePipeline(input: { now: Date; passwordHash: string; salt: string }): unknown[] {
      const pipeline = softDeletePipeline(input) as Array<{ $replaceWith: Record<string, unknown> }>;
      edit(pipeline[0].$replaceWith);
      return pipeline;
    }
  } as unknown as ServiceClass;
}

const repoOf = (svc: unknown) => (svc as { userRepository: { findOne(c: unknown): Promise<User | null> } }).userRepository;

const MUTANTS: Array<{ rule: string; name: string; service?: ServiceClass; faults?: Record<string, boolean> }> = [
  { rule: 'D1', name: 'service that keeps the email', service: pipelineMutant((f) => { f.email = '$email'; }) },
  { rule: 'D2', name: 'service that keeps the first name', service: pipelineMutant((f) => { f.firstName = '$firstName'; }) },
  { rule: 'D3', name: 'service that keeps the password material', service: pipelineMutant((f) => { f.passwordHash = '$passwordHash'; f.salt = '$salt'; }) },
  { rule: 'D4', name: 'service that keeps a verification field', service: pipelineMutant((f) => { f.emailVerificationTokenHash = '$emailVerificationTokenHash'; }) },
  { rule: 'D5', name: 'service that keeps a personal key', service: pipelineMutant((f) => { f.attributes = '$attributes'; }) },
  { rule: 'D6', name: 'service that drops every attribute', service: pipelineMutant((f) => { delete f.attributes; }) },
  { rule: 'D7', name: 'service that keeps the roles', service: pipelineMutant((f) => { f.roles = '$roles'; }) },
  {
    rule: 'D8',
    name: 'service that keeps the reset tokens',
    service: class extends SyntheticKeyService {
      protected async cleanResetTokens(): Promise<void> {
        return undefined;
      }
    } as unknown as ServiceClass,
  },
  { rule: 'D9', name: 'service with no version bump', service: pipelineMutant((f) => { f.version = '$version'; }) },
  {
    rule: 'D9',
    name: 'service that hard deletes',
    service: class extends SyntheticKeyService {
      protected async writeTombstone(userId: ObjectId): Promise<boolean> {
        const stub = (this as unknown as { rawCollection(n: string): UsersCollectionStub }).rawCollection(User.name);
        return stub.docs.delete(String(userId));
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D10',
    name: 'service whose event carries the email',
    service: class extends SyntheticKeyService {
      protected async announceDeleted(id: string, now: Date): Promise<void> {
        await (this as unknown as { thonnasEvents: { publish(e: unknown): Promise<void> } }).thonnasEvents.publish({
          eventType: USER_EVENTS.DELETED,
          aggregateId: id,
          occurredAt: now.toISOString(),
          payload: { userId: id, deletedAt: now.toISOString(), email: THE_EMAIL },
        });
        (this as unknown as { thonnasMetrics: { recordCounter(...a: unknown[]): void } }).thonnasMetrics.recordCounter(USER_EVENTS.DELETED, 1, { aggregate_id: id });
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D10',
    name: 'service that publishes before the write',
    service: class extends SyntheticKeyService {
      protected async writeTombstone(userId: ObjectId, now: Date): Promise<boolean> {
        await this.announceDeleted(userId.toHexString(), now);
        return super.writeTombstone(userId, now);
      }
      protected async announceDeleted(id: string, now: Date): Promise<void> {
        if ((this as unknown as { announced?: boolean }).announced) return;
        (this as unknown as { announced?: boolean }).announced = true;
        return super.announceDeleted(id, now);
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D11',
    name: 'service that publishes a second event on a repeat',
    service: class extends SyntheticKeyService {
      protected async writeTombstone(userId: ObjectId, now: Date): Promise<boolean> {
        const { unusableCredentials } = await import('./user-soft-delete');
        const { passwordHash, salt } = unusableCredentials();
        const users = (this as unknown as { rawCollection(n: string): { updateOne(f: unknown, u: unknown): Promise<{ matchedCount: number }> } }).rawCollection(User.name);
        return (await users.updateOne({ _id: userId }, this.deletePipeline({ now, passwordHash, salt }))).matchedCount > 0;
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D12',
    name: 'findById that does not hide a deleted user',
    service: class extends SyntheticKeyService {
      async findById(id: string): Promise<User> {
        const u = await repoOf(this).findOne({ _id: new ObjectId(id) });
        if (!u) throw new NotFoundException('User not found');
        return u;
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D12',
    name: 'findByEmail that does not hide a deleted user',
    service: class extends SyntheticKeyService {
      async findByEmail(email: string): Promise<User | null> {
        return repoOf(this).findOne({ email });
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D12',
    name: 'list that holds deleted users',
    service: class extends SyntheticKeyService {
      async getAllUsers(): Promise<User[]> {
        return (this as unknown as { userRepository: { findAll(): Promise<User[]> } }).userRepository.findAll();
      }
    } as unknown as ServiceClass,
  },
  {
    rule: 'D13',
    name: 'refresh token for a deleted user',
    service: class extends SyntheticKeyService {
      async findById(id: string): Promise<User> {
        const u = await repoOf(this).findOne({ _id: new ObjectId(id) });
        if (!u) throw new NotFoundException('User not found');
        return u;
      }
    } as unknown as ServiceClass,
  },
  { rule: 'D14', name: 'attributes provider that reads the tombstone', faults: { ignoreNullEquality: true } },
  { rule: 'D15', name: 'late writer that writes to a tombstone', faults: { ignoreNullEquality: true } },
];

describe('soft delete of a user (identity.user.lifecycle)', () => {
  const RULES = Object.keys(CHECKS);

  it('has a check for every rule D1 to D15', () => {
    expect(RULES).toEqual(Array.from({ length: 15 }, (_, i) => `D${i + 1}`));
  });

  describe.each(RULES)('[%s]', (rule) => {
    it(`[${rule}] holds for the module`, async () => {
      expect(await CHECKS[rule](new World())).toEqual([]);
    });
  });

  it('[D10] a failed publish keeps the write, fails the call and counts the lost event', async () => {
    const w = new World();
    w.events.failWith = new Error('bus down');
    await expect(del(w)).rejects.toThrow('bus down');
    expect(isDate(w.doc().deletedAt)).toBe(true);
    expect(w.metrics.recordCounter).toHaveBeenCalledWith(`${USER_EVENTS.DELETED}.publish_failed`, 1, { aggregate_id: w.id });
    w.events.failWith = undefined;
    await del(w);
    expect(w.events.envelopes).toHaveLength(0);
  });

  it('[D5] the default list is empty: tm-user names no project key, a project lists its own', () => {
    expect(PERSONAL_ATTRIBUTE_KEYS).toEqual([]);
    expect(new World(UsersService as never).svc['personalAttributeKeys']()).toEqual([]);
  });

  it('[D9] the stored document of the fixture holds the fields the table claims', () => {
    expect(Object.keys(fullUser()).sort()).toEqual(
      [...ALLOWED_TOP_LEVEL.filter((k) => !['_id', 'deletedAt'].includes(k)), 'emailVerificationTokenHash', 'emailVerificationExpiresAt', 'emailVerifiedAt', 'emailVerificationSentCount', 'emailVerificationWindowStart', 'firstName', 'namespacedAttributes', 'futureField'].sort(),
    );
  });

  describe('negative cases', () => {
    it('lists exactly the mutants the table names', () => {
      expect(MUTANTS.map((m) => `${m.rule} ${m.name}`)).toEqual([
        'D1 service that keeps the email',
        'D2 service that keeps the first name',
        'D3 service that keeps the password material',
        'D4 service that keeps a verification field',
        'D5 service that keeps a personal key',
        'D6 service that drops every attribute',
        'D7 service that keeps the roles',
        'D8 service that keeps the reset tokens',
        'D9 service with no version bump',
        'D9 service that hard deletes',
        'D10 service whose event carries the email',
        'D10 service that publishes before the write',
        'D11 service that publishes a second event on a repeat',
        'D12 findById that does not hide a deleted user',
        'D12 findByEmail that does not hide a deleted user',
        'D12 list that holds deleted users',
        'D13 refresh token for a deleted user',
        'D14 attributes provider that reads the tombstone',
        'D15 late writer that writes to a tombstone',
      ]);
      expect(MUTANTS).toHaveLength(19);
      expect(new Set(MUTANTS.map((m) => m.rule)).size).toBe(15);
    });

    it.each(MUTANTS.map((m) => [`fails a ${m.name} [${m.rule}]`, m] as const))('%s', async (_title, mutant) => {
      const world = new World(mutant.service ?? (SyntheticKeyService as never), mutant.faults);
      const violations = await CHECKS[mutant.rule](world).catch((e: Error) => tag(mutant.rule, [`threw ${e.message}`]));
      expect(violations.length).toBeGreaterThan(0);
      expect(violations.every((v) => v.startsWith(`[${mutant.rule}] `))).toBe(true);
    });

    it('the unmutated module passes every check the mutants are judged by', async () => {
      for (const rule of RULES) {
        expect(await CHECKS[rule](new World())).toEqual([]);
      }
    });
  });
});

