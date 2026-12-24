// @intent Same rule as infra-cdk's planner: a domain pattern that does not place `{deploy-slug}` itself gets the slug prefixed to its
// first label, so the URLs clients are configured with match the records and listener rules that apply creates.
export function prefixDeploySlug(pattern: string, slug: string): string {
  if (!slug || !pattern.includes('{rootDomain}') || pattern.includes('{deploy-slug}')) return pattern;
  return pattern.replace(/^([a-z][a-z0-9+.-]*:\/\/)?/i, (scheme) => `${scheme}${slug}-`);
}

