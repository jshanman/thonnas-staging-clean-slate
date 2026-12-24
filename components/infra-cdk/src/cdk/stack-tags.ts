// @intent How apply hands the ownership tags to the CDK app: one context value, parsed back in runtime.ts.
export const STACK_TAGS_CONTEXT_KEY = 'ThonnasStackTags';

/** `key=value` pairs joined with `,` (values are tag-safe: no commas). */
export const formatStackTagsContext = (tags: Record<string, string>): string =>
  Object.entries(tags)
    .map(([key, value]) => `${key}=${value.replace(/,/g, '-')}`)
    .join(',');

export const parseStackTagsContext = (raw: unknown): Record<string, string> | undefined => {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const tags: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) tags[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return Object.keys(tags).length ? tags : undefined;
};

