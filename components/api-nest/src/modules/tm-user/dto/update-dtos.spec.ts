import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { getMetadataStorage, validate } from 'class-validator';
import { UpdateUserDto } from './update-user.dto';
import { AdminUpdateUserDto } from './admin-update-user.dto';
import { World } from '../user-soft-delete.test-support';
import { UsersController } from '../users.controller';

/** No endpoint may set an email, a password hash or a salt (FEAT-008 AC-12.7). */
const FORBIDDEN = ['email', 'passwordHash', 'salt', 'password', 'credentialManaged', 'credentialManagedBy', 'tokensValidAfter'];

describe.each([
  ['UpdateUserDto (profile update)', UpdateUserDto],
  ['AdminUpdateUserDto (admin update)', AdminUpdateUserDto],
])('%s', (_name, Dto) => {
  it('declares no email, password, hash, salt or credential field', () => {
    const declared = getMetadataStorage()
      .getTargetValidationMetadatas(Dto, '', true, false)
      .map((m) => m.propertyName);
    for (const field of FORBIDDEN) expect(declared).not.toContain(field);
  });

  it('rejects a body that carries them when the host validates with whitelist and forbidNonWhitelisted', async () => {
    const body = { email: 'x@example.com', passwordHash: 'h', salt: 's', credentialManaged: false, tokensValidAfter: '2020-01-01' };
    const errors = await validate(plainToInstance(Dto as never, body) as object, { whitelist: true, forbidNonWhitelisted: true });
    const rejected = errors.map((e) => e.property);
    for (const field of ['email', 'passwordHash', 'salt', 'credentialManaged', 'tokensValidAfter']) expect(rejected).toContain(field);
  });
});

describe('the services ignore them even when a body slips past validation', () => {
  it('updateUser and adminUpdateUser leave email, hash, salt and the managed fields alone', async () => {
    const world = new World();
    const id = world.seedOther({ email: 'keep@example.com', passwordHash: 'keep-hash', salt: 'keep-salt' });
    const slipped = { firstName: 'Pat', email: 'evil@example.com', passwordHash: 'x', salt: 'y', credentialManaged: true, tokensValidAfter: new Date(0) };
    await world.svc.updateUser(id, slipped as never, { userId: id } as never);
    await world.svc.adminUpdateUser(id, slipped as never);
    const doc = world.stub.docs.get(id) as Record<string, unknown>;
    expect(doc.email).toBe('keep@example.com');
    expect(doc.passwordHash).toBe('keep-hash');
    expect(doc.salt).toBe('keep-salt');
    expect(doc.credentialManaged).toBeUndefined();
    expect(doc.tokensValidAfter).toBeUndefined();
  });
});

describe('user responses', () => {
  it('do not expose the managed flag, who manages it or tokensValidAfter', async () => {
    const world = new World();
    const id = world.seedOther({ credentialManaged: true, credentialManagedBy: 'secret-manager', tokensValidAfter: new Date() });
    const controller = new UsersController(world.svc);
    const body = JSON.stringify(await controller.adminGetUserById(id));
    for (const field of ['credentialManaged', 'credentialManagedBy', 'tokensValidAfter', 'passwordHash', 'salt']) expect(body).not.toContain(field);
  });
});

