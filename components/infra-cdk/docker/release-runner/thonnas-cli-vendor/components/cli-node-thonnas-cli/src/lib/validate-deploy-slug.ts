/** Max length for a single DNS hostname label (RFC 1035). */
const MAX_DEPLOY_SLUG_LENGTH = 63;

// @intent Only ASCII letters, digits, hyphen — no underscore or dot (hostname label)
const ALLOWED_CHARS = /^[a-zA-Z0-9-]+$/;

/**
 * @intent Reject deploy slugs that break hostname/DNS label templates before derivations or infra run
 *
 * Validates a deploy slug for use in hostname segments and similar templates.
 * Rules: 1–63 chars; only letters, digits, hyphens; must start with a letter; must not end with '-'.
 *
 * @throws Error with a clear message when invalid
 */
export function assertValidDeploySlug(slug: string): void {
  if (slug.length < 1 || slug.length > MAX_DEPLOY_SLUG_LENGTH) {
    throw new Error(
      `Invalid deploy slug "${slug}": length must be between 1 and ${MAX_DEPLOY_SLUG_LENGTH} characters (DNS hostname label limit).`,
    );
  }
  if (!ALLOWED_CHARS.test(slug)) {
    throw new Error(
      `Invalid deploy slug "${slug}": use only letters (a–z, A–Z), digits, and hyphens — no spaces, underscores, or dots.`,
    );
  }
  if (!/^[a-zA-Z]/.test(slug)) {
    throw new Error(
      `Invalid deploy slug "${slug}": must start with a letter (a–z or A–Z), not a digit or hyphen (hostname segment rules).`,
    );
  }
  if (slug.endsWith('-')) {
    throw new Error(
      `Invalid deploy slug "${slug}": must not end with a hyphen (hostname segment rules). Examples: beta, my-service, rel1a`,
    );
  }
}

