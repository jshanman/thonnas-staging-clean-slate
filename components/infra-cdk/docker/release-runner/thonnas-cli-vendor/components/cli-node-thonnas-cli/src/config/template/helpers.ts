/**
 * Handlebars template helpers for thonnas infra/config resolution.
 *
 * @example
 * // URL helper - intelligently builds URLs omitting default ports
 * {{url endpoints.external.default}}/auth/callback
 * // → https://some.domain.com/auth/callback (port 443 omitted)
 * // → http://localhost:3000/auth/callback (non-default port included)
 */

import Handlebars from 'handlebars';

export interface EndpointDescriptor {
  protocol?: string;
  host?: string;
  port?: number;
  url?: string;
}

/**
 * Default ports that should be omitted from URLs.
 */
const DEFAULT_PORTS: Record<string, number> = {
  http: 80,
  https: 443,
};

/**
 * Build a URL from an endpoint descriptor, intelligently omitting default ports.
 *
 * @param endpoint - The endpoint descriptor with protocol, host, and optional port
 * @returns A properly formatted URL string
 *
 * @example
 * buildUrl({ protocol: 'https', host: 'example.com', port: 443 })
 * // → 'https://example.com'
 *
 * buildUrl({ protocol: 'http', host: 'localhost', port: 3000 })
 * // → 'http://localhost:3000'
 */
export const buildUrl = (endpoint: EndpointDescriptor | undefined): string => {
  if (!endpoint) return '';

  // If endpoint already has a pre-built URL, use it
  if (endpoint.url) return endpoint.url;

  const protocol = endpoint.protocol ?? 'https';
  const host = endpoint.host ?? 'localhost';
  const port = endpoint.port;

  // Check if port should be omitted (default port for protocol)
  const defaultPort = DEFAULT_PORTS[protocol.toLowerCase()];
  const includePort = port !== undefined && port !== defaultPort;

  return includePort ? `${protocol}://${host}:${port}` : `${protocol}://${host}`;
};

/**
 * Register all thonnas template helpers on a Handlebars instance.
 *
 * @param handlebars - The Handlebars instance to register helpers on
 */
export const registerHelpers = (handlebars: typeof Handlebars): void => {
  /**
   * URL helper - builds a URL from an endpoint descriptor.
   * Omits default ports (443 for https, 80 for http).
   *
   * @example
   * {{url endpoints.external.default}}/auth/callback
   */
  handlebars.registerHelper('url', (endpoint: EndpointDescriptor | undefined) => {
    return buildUrl(endpoint);
  });

  /**
   * JSON helper - stringify an object for debugging or JSON config values.
   *
   * @example
   * {{json endpoints}}
   */
  handlebars.registerHelper('json', (value: unknown) => {
    return JSON.stringify(value, null, 2);
  });

  /**
   * Coalesce helper - return first defined value.
   *
   * @example
   * {{coalesce endpoints.external.default.port 443}}
   */
  handlebars.registerHelper('coalesce', (...args: unknown[]) => {
    // Last argument is the Handlebars options object
    const values = args.slice(0, -1);
    for (const value of values) {
      if (value !== undefined && value !== null && value !== '') {
        return value;
      }
    }
    return '';
  });

  /**
   * If-eq helper - conditional based on equality.
   *
   * @example
   * {{#if-eq protocol "https"}}secure{{/if-eq}}
   */
  handlebars.registerHelper('if-eq', function (
    this: unknown,
    a: unknown,
    b: unknown,
    options: Handlebars.HelperOptions,
  ) {
    return a === b ? options.fn(this) : options.inverse(this);
  });

  /**
   * Unless-eq helper - conditional based on inequality.
   *
   * @example
   * {{#unless-eq port 443}}:{{port}}{{/unless-eq}}
   */
  handlebars.registerHelper('unless-eq', function (
    this: unknown,
    a: unknown,
    b: unknown,
    options: Handlebars.HelperOptions,
  ) {
    return a !== b ? options.fn(this) : options.inverse(this);
  });
};

/**
 * Create a pre-configured Handlebars instance with all thonnas helpers registered.
 *
 * @returns A new Handlebars instance with helpers registered
 */
export const createTemplateEngine = (): typeof Handlebars => {
  const instance = Handlebars.create();
  registerHelpers(instance);
  return instance;
};

/**
 * Render a template string with the given context.
 *
 * @param template - The Handlebars template string
 * @param context - The data context for rendering
 * @returns The rendered string
 *
 * @example
 * renderTemplate('{{url endpoints.external.default}}/api', { endpoints: { external: { default: { protocol: 'https', host: 'api.example.com' } } } })
 * // → 'https://api.example.com/api'
 */
export const renderTemplate = (template: string, context: Record<string, unknown>): string => {
  const engine = createTemplateEngine();
  const compiled = engine.compile(template, { noEscape: true });
  return compiled(context);
};

export default {
  buildUrl,
  registerHelpers,
  createTemplateEngine,
  renderTemplate,
};


