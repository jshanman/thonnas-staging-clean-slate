import { createHmac } from 'crypto'
import { verifyShopperJwt, bearerToken } from './entitlement.auth'
import { EntitlementUnauthorizedError } from './entitlement.errors'

function signToken(payload: Record<string, unknown>, secret: string): string {
  const b64url = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url')
  const header = b64url({ alg: 'HS256', typ: 'JWT' })
  const body = b64url(payload)
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${sig}`
}

describe('verifyShopperJwt', () => {
  it('verifies a token signed with the explicit secret param', () => {
    const token = signToken({ sub: 'u1', email: 'a@example.com' }, 'test-secret')
    expect(verifyShopperJwt(token, 'test-secret')).toEqual({ sub: 'u1', email: 'a@example.com' })
  })

  it('rejects a token signed with a different secret', () => {
    const token = signToken({ sub: 'u1', email: 'a@example.com' }, 'wrong-secret')
    expect(() => verifyShopperJwt(token, 'test-secret')).toThrow(EntitlementUnauthorizedError)
  })

  it('reads SECRET__TM_USER_JWT_SECRET (tm-user/api-nest import), not API_MEDUSA_JWT_SECRET/JWT_SECRET', () => {
    const prevTmUser = process.env.SECRET__TM_USER_JWT_SECRET
    const prevApiMedusa = process.env.API_MEDUSA_JWT_SECRET
    const prevJwt = process.env.JWT_SECRET
    // @intent These two are Medusa's own admin-panel JWT secret (unrelated token system); a
    // token signed with that secret must NOT verify against this endpoint's default lookup.
    process.env.API_MEDUSA_JWT_SECRET = 'medusa-admin-secret'
    process.env.JWT_SECRET = 'medusa-admin-secret'
    process.env.SECRET__TM_USER_JWT_SECRET = 'shared-tm-user-secret'
    try {
      const realToken = signToken({ sub: 'u1', email: 'a@example.com' }, 'shared-tm-user-secret')
      expect(verifyShopperJwt(realToken)).toEqual({ sub: 'u1', email: 'a@example.com' })

      const adminSecretToken = signToken({ sub: 'u1', email: 'a@example.com' }, 'medusa-admin-secret')
      expect(() => verifyShopperJwt(adminSecretToken)).toThrow(EntitlementUnauthorizedError)
    } finally {
      if (prevTmUser === undefined) delete process.env.SECRET__TM_USER_JWT_SECRET
      else process.env.SECRET__TM_USER_JWT_SECRET = prevTmUser
      if (prevApiMedusa === undefined) delete process.env.API_MEDUSA_JWT_SECRET
      else process.env.API_MEDUSA_JWT_SECRET = prevApiMedusa
      if (prevJwt === undefined) delete process.env.JWT_SECRET
      else process.env.JWT_SECRET = prevJwt
    }
  })

  it('throws when no secret is configured at all (e.g. tm-user not installed)', () => {
    const prevTmUser = process.env.SECRET__TM_USER_JWT_SECRET
    delete process.env.SECRET__TM_USER_JWT_SECRET
    try {
      const token = signToken({ sub: 'u1', email: 'a@example.com' }, 'anything')
      expect(() => verifyShopperJwt(token)).toThrow(EntitlementUnauthorizedError)
    } finally {
      if (prevTmUser === undefined) delete process.env.SECRET__TM_USER_JWT_SECRET
      else process.env.SECRET__TM_USER_JWT_SECRET = prevTmUser
    }
  })

  it('rejects malformed tokens', () => {
    expect(() => verifyShopperJwt('not-a-jwt', 'secret')).toThrow(EntitlementUnauthorizedError)
  })
})

describe('bearerToken', () => {
  it('extracts the token from a Bearer header', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi')
  })

  it('returns empty string for a missing or malformed header', () => {
    expect(bearerToken(undefined)).toBe('')
    expect(bearerToken('Basic abc')).toBe('')
  })
})

