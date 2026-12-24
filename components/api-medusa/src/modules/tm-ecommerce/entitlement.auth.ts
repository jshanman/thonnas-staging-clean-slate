import { createHmac, timingSafeEqual } from 'crypto'
import { EntitlementUnauthorizedError } from './entitlement.errors'

export type ShopperJwt = {
  sub: string
  email: string
}

function b64urlJson(part: string): unknown {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/')
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  return JSON.parse(Buffer.from(padded + pad, 'base64').toString('utf8'))
}

// @intent TM_USER_JWT_SECRET is imported from api-nest/tm-user (thonnas-secrets.json), not
// API_MEDUSA_JWT_SECRET/JWT_SECRET -- those sign Medusa's own admin-panel JWTs (medusa-config.js
// http.jwtSecret), an unrelated token system that happens to share this env var name. config
// resolve only ever writes the SECRET__-prefixed form for an import without a cloneTo; there is
// no bare TM_USER_JWT_SECRET in .env.{env}.
function jwtSecret(): string {
  return process.env.SECRET__TM_USER_JWT_SECRET || ''
}

/**
 * @intent Verify tm-user HS256 JWT (`sub` + `email`). Trim email. No Medusa login.
 */
export function verifyShopperJwt(
  token: string,
  secret = jwtSecret(),
): ShopperJwt {
  if (!token || !secret) {
    throw new EntitlementUnauthorizedError()
  }
  const parts = token.split('.')
  if (parts.length !== 3) {
    throw new EntitlementUnauthorizedError('Invalid token')
  }
  const [header, payload, sig] = parts
  const expected = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new EntitlementUnauthorizedError('Invalid token')
  }
  let body: Record<string, unknown>
  try {
    const headerJson = b64urlJson(header) as { alg?: string }
    if (headerJson.alg !== 'HS256') {
      throw new EntitlementUnauthorizedError('Invalid token')
    }
    body = b64urlJson(payload) as Record<string, unknown>
  } catch (err) {
    if (err instanceof EntitlementUnauthorizedError) {
      throw err
    }
    throw new EntitlementUnauthorizedError('Invalid token')
  }
  const sub = typeof body.sub === 'string' ? body.sub : ''
  const email = typeof body.email === 'string' ? body.email.trim() : ''
  if (!sub || !email) {
    throw new EntitlementUnauthorizedError('Invalid token')
  }
  return { sub, email }
}

export function bearerToken(header: string | undefined): string {
  if (!header || typeof header !== 'string') {
    return ''
  }
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() ?? ''
}

