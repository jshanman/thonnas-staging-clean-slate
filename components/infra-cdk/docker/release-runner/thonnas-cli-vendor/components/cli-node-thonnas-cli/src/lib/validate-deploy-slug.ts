/**
 * Longest deploy slug. Infra providers put the slug in stack, resource and secret names and cut it at this length,
 * so a longer slug would silently share names with another slug that starts the same way.
 */
export const MAX_DEPLOY_SLUG_LENGTH = 32;

/** Kept for callers of the derived-slug limit; it is the same limit as every other slug. */
export const MAX_DERIVED_DEPLOY_SLUG_LENGTH = MAX_DEPLOY_SLUG_LENGTH;

// @intent Only lowercase ASCII letters, digits, hyphen — no underscore or dot (hostname label)
const ALLOWED_CHARS = /^[a-z0-9-]+$/;

/**
 * @intent Accept only a slug that infra providers use exactly as written, so the CLI, stack names, secret names and
 * release receipts all mean the same deployment
 *
 * Providers lowercase the slug, turn other characters into hyphens, collapse repeated hyphens and cut at 32
 * characters. A slug any of that would change is rejected here instead of being renamed out of sight.
 * Rules: 1–32 chars; only lowercase letters, digits, hyphens; starts with a letter; no trailing or doubled hyphen.
 *
 * @throws Error with a clear message when invalid
 */
export function assertValidDeploySlug(slug: string): void {
  if (slug.length < 1 || slug.length > MAX_DEPLOY_SLUG_LENGTH) {
    throw new Error(
      `Invalid deploy slug "${slug}": length must be between 1 and ${MAX_DEPLOY_SLUG_LENGTH} characters (infra names are cut at ${MAX_DEPLOY_SLUG_LENGTH}, so a longer slug could collide with another). For a branch name use \`thonnas infra deploy-slug --from-ref <branch>\`.`,
    );
  }
  if (/[A-Z]/.test(slug) && ALLOWED_CHARS.test(slug.toLowerCase())) {
    throw new Error(
      `Invalid deploy slug "${slug}": use lowercase letters only. Infra names are lowercase, so "${slug}" and "${slug.toLowerCase()}" would be the same deployment; pass "${slug.toLowerCase()}".`,
    );
  }
  if (!ALLOWED_CHARS.test(slug)) {
    throw new Error(
      `Invalid deploy slug "${slug}": use only lowercase letters (a–z), digits, and hyphens — no spaces, underscores, or dots.`,
    );
  }
  if (!/^[a-z]/.test(slug)) {
    throw new Error(
      `Invalid deploy slug "${slug}": must start with a letter (a–z), not a digit or hyphen (hostname segment rules).`,
    );
  }
  if (slug.endsWith('-')) {
    throw new Error(
      `Invalid deploy slug "${slug}": must not end with a hyphen (hostname segment rules). Examples: beta, my-service, rel1a`,
    );
  }
  if (slug.includes('--')) {
    throw new Error(
      `Invalid deploy slug "${slug}": must not contain a doubled hyphen (infra names collapse it to one, so it would collide with "${slug.replace(/-+/g, '-')}").`,
    );
  }
}

// @intent Treat an empty, blank or all-separator slug as "no slug" so it never adds a name segment
export function normalizeDeploySlug(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || /^-+$/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * @intent Resolve the deploy slug of one command run: the flag wins, else THONNAS_DEPLOY_SLUG
 *
 * `flagValue` is the Commander value of `--deploy-slug [slug]`: a string, `true` for a bare flag, or undefined.
 * A bare, empty, blank or all-separator flag means "use THONNAS_DEPLOY_SLUG" (same as `thonnas config resolve`).
 * Returns undefined when neither names a slug. A slug that is set but invalid throws.
 */
export function resolveDeploySlug(
  flagValue: unknown,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const slug = normalizeDeploySlug(flagValue) ?? normalizeDeploySlug(env.THONNAS_DEPLOY_SLUG);
  if (slug) assertValidDeploySlug(slug);
  return slug;
}

/**
 * @intent Turn a git branch (or any ref-like label such as pr-42) into a valid deploy slug, in one place
 *
 * Rules: drop a leading refs/heads/ or refs/tags/; lowercase; every run of characters outside a-z, 0-9 becomes one
 * hyphen; no leading or trailing hyphen; a slug that would start with a digit gets the prefix "b-"; at most
 * 32 characters. A name that had to be cut keeps its first 25 characters plus "-" and 6 hex characters of the
 * SHA-256 of the original ref, so two long branches that share a prefix do not share a deployment.
 *
 * @throws Error when the ref has no letter or digit to build a slug from
 */
export function deploySlugFromRef(ref: string): string {
  const original = String(ref ?? '').trim();
  const name = original.replace(/^refs\/(heads|tags)\//, '');
  let slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    throw new Error(`Cannot derive a deploy slug from "${ref}": it has no letter or digit.`);
  }
  if (!/^[a-z]/.test(slug)) slug = `b-${slug}`;
  if (slug.length > MAX_DERIVED_DEPLOY_SLUG_LENGTH) {
    const { createHash } = require('node:crypto') as typeof import('node:crypto');
    const hash = createHash('sha256').update(original).digest('hex').slice(0, 6);
    const head = slug.slice(0, MAX_DERIVED_DEPLOY_SLUG_LENGTH - hash.length - 1).replace(/-+$/g, '');
    slug = `${head}-${hash}`;
  }
  assertValidDeploySlug(slug);
  return slug;
}

