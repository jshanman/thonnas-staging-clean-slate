// Must load before Medusa registers /store publishable-key middleware.
// Package "exports" block the subpath, so load the file from node_modules.
// medusa start can chdir to .medusa/server; do not require() against process.cwd() only.
const fs = require('fs') as typeof import('fs')
const path = require('path') as typeof import('path')
const publishableKeyRel =
  'node_modules/@medusajs/framework/dist/http/middlewares/ensure-publishable-api-key.js'
const publishableKeyCandidates = [
  path.join(process.cwd(), publishableKeyRel),
  path.join(process.cwd(), '..', publishableKeyRel),
  path.join(__dirname, '..', publishableKeyRel),
  path.join(__dirname, '..', '..', '..', publishableKeyRel),
]
const publishableKeyPath = publishableKeyCandidates.find((candidate) =>
  fs.existsSync(candidate),
)
if (!publishableKeyPath) {
  throw new Error(
    `Cannot find ensure-publishable-api-key.js. Tried: ${publishableKeyCandidates.join(', ')}`,
  )
}
const publishable = require(publishableKeyPath) as {
  ensurePublishableApiKeyMiddleware: (
    req: { path?: string; originalUrl?: string },
    res: unknown,
    next: () => unknown,
  ) => unknown
}

const original = publishable.ensurePublishableApiKeyMiddleware

// @intent Skip Medusa publishable-key check on public /store/ecommerce catalog.
publishable.ensurePublishableApiKeyMiddleware = async function skipPkForEcommerce(
  req,
  res,
  next,
) {
  const pathName = req.path || ''
  const originalUrl = req.originalUrl || ''
  if (pathName.startsWith('/ecommerce') || originalUrl.includes('/store/ecommerce')) {
    return next()
  }
  return original(req, res, next)
}

