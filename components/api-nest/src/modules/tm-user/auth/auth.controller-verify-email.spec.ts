import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UseGuards } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

describe('POST /auth/verify-email', () => {
  it('hands the validated token to the service and returns its answer', async () => {
    const authService = { verifyEmail: jest.fn().mockResolvedValue({ verified: true, alreadyVerified: false }) };
    const controller = new AuthController(authService as never);
    const dto = { token: 'b'.repeat(43) };
    await expect(controller.verifyEmail(dto)).resolves.toEqual({ verified: true, alreadyVerified: false });
    expect(authService.verifyEmail).toHaveBeenCalledWith(dto);
  });

  it('is public: no guard on the route', () => {
    const guards = Reflect.getMetadata('__guards__', AuthController.prototype.verifyEmail);
    expect(guards).toBeUndefined();
    void UseGuards;
    void JwtAuthGuard;
  });

  it.each([
    ['a token of the exact length', 'c'.repeat(43), 0],
    ['a url-safe token', `${'A-_'.repeat(14)}Ab`.slice(0, 43), 0],
    // any other shape is just an unknown token for the service (invalid_token), not a validation error with another code
    ['a short token', 'short', 0],
    ['a token of another length', 'd'.repeat(44), 0],
    ['an unusual character', `${'e'.repeat(42)}!`, 0],
    ['an absurdly long token', 'f'.repeat(300), 1],
    ['an empty token', '', 1],
  ])('validates %s', async (_label, token, errors) => {
    expect(await validate(plainToInstance(VerifyEmailDto, { token }))).toHaveLength(errors as number);
  });

  it('rejects a missing or non-string token', async () => {
    expect((await validate(plainToInstance(VerifyEmailDto, {}))).length).toBeGreaterThan(0);
    expect((await validate(plainToInstance(VerifyEmailDto, { token: 123 }))).length).toBeGreaterThan(0);
  });
});

describe('POST /auth/resend-verification', () => {
  it('is guarded and sends for the signed-in user only', async () => {
    const authService = { resendVerification: jest.fn().mockResolvedValue({ sent: true }) };
    const controller = new AuthController(authService as never);
    const guards = Reflect.getMetadata('__guards__', AuthController.prototype.resendVerification);
    expect(guards).toContain(JwtAuthGuard);
    await expect(controller.resendVerification({ userId: 'u1', email: 'x@y.z', roles: [] })).resolves.toEqual({ sent: true });
    expect(authService.resendVerification).toHaveBeenCalledWith('u1');
  });
});

