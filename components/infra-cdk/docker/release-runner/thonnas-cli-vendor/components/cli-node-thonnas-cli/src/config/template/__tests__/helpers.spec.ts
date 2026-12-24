import { describe, it, expect } from '@jest/globals';
import { buildUrl, renderTemplate, createTemplateEngine } from '../helpers';

describe('template helpers', () => {
  describe('buildUrl', () => {
    it('returns empty string for undefined endpoint', () => {
      expect(buildUrl(undefined)).toBe('');
    });

    it('returns pre-built URL if available', () => {
      expect(buildUrl({ url: 'https://example.com/path' })).toBe('https://example.com/path');
    });

    it('omits port 443 for https', () => {
      expect(buildUrl({ protocol: 'https', host: 'example.com', port: 443 })).toBe('https://example.com');
    });

    it('omits port 80 for http', () => {
      expect(buildUrl({ protocol: 'http', host: 'example.com', port: 80 })).toBe('http://example.com');
    });

    it('includes non-default port for https', () => {
      expect(buildUrl({ protocol: 'https', host: 'example.com', port: 8443 })).toBe('https://example.com:8443');
    });

    it('includes non-default port for http', () => {
      expect(buildUrl({ protocol: 'http', host: 'localhost', port: 3000 })).toBe('http://localhost:3000');
    });

    it('defaults to https if protocol is not specified', () => {
      expect(buildUrl({ host: 'example.com' })).toBe('https://example.com');
    });

    it('defaults to localhost if host is not specified', () => {
      expect(buildUrl({ protocol: 'http', port: 8080 })).toBe('http://localhost:8080');
    });

    it('handles missing port (uses no port in URL)', () => {
      expect(buildUrl({ protocol: 'https', host: 'example.com' })).toBe('https://example.com');
    });
  });

  describe('renderTemplate', () => {
    it('renders simple path expressions', () => {
      const result = renderTemplate('{{host}}', { host: 'example.com' });
      expect(result).toBe('example.com');
    });

    it('renders nested path expressions', () => {
      const result = renderTemplate('{{endpoints.external.default.host}}', {
        endpoints: { external: { default: { host: 'api.example.com' } } },
      });
      expect(result).toBe('api.example.com');
    });

    it('renders url helper', () => {
      const result = renderTemplate('{{url endpoints.external.default}}', {
        endpoints: { external: { default: { protocol: 'https', host: 'example.com', port: 443 } } },
      });
      expect(result).toBe('https://example.com');
    });

    it('renders url helper with non-default port', () => {
      const result = renderTemplate('{{url endpoints.external.default}}', {
        endpoints: { external: { default: { protocol: 'http', host: 'localhost', port: 4200 } } },
      });
      expect(result).toBe('http://localhost:4200');
    });

    it('appends path after url helper', () => {
      const result = renderTemplate('{{url endpoints.external.default}}/auth/callback', {
        endpoints: { external: { default: { protocol: 'https', host: 'web.example.com', port: 443 } } },
      });
      expect(result).toBe('https://web.example.com/auth/callback');
    });

    it('renders coalesce helper', () => {
      expect(renderTemplate('{{coalesce undefined null "default"}}', {})).toBe('default');
      expect(renderTemplate('{{coalesce "first" "second"}}', {})).toBe('first');
    });

    it('renders json helper', () => {
      const result = renderTemplate('{{json data}}', { data: { key: 'value' } });
      expect(result).toContain('"key": "value"');
    });

    it('renders empty string for missing values', () => {
      const result = renderTemplate('{{missing}}', {});
      expect(result).toBe('');
    });
  });

  describe('createTemplateEngine', () => {
    it('creates independent Handlebars instances', () => {
      const engine1 = createTemplateEngine();
      const engine2 = createTemplateEngine();
      expect(engine1).not.toBe(engine2);
    });

    it('has url helper registered', () => {
      const engine = createTemplateEngine();
      const template = engine.compile('{{url endpoint}}');
      const result = template({ endpoint: { protocol: 'https', host: 'test.com', port: 443 } });
      expect(result).toBe('https://test.com');
    });
  });
});


