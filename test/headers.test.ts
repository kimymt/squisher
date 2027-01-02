// The production headers are only data in public/_headers, so nothing else
// fails when one is dropped or loosened. Update these values on purpose only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseHeaders } from '../tools/pages-headers';

const rules = parseHeaders(readFileSync('public/_headers', 'utf8'));

describe('public/_headers', () => {
  it('keeps the strict CSP: nothing leaves the origin, no inline code, no framing', () => {
    const directives = rules['/*']['Content-Security-Policy'].split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources.join(' ')];
    });
    expect(Object.fromEntries(directives)).toEqual({
      'default-src': "'self'",
      'script-src': "'self'",
      'style-src': "'self'",
      'img-src': "'self' blob:",
      'worker-src': "'self'",
      'connect-src': "'self'",
      'manifest-src': "'self'",
      'object-src': "'none'",
      'base-uri': "'none'",
      'form-action': "'none'",
      'frame-ancestors': "'none'",
    });
  });

  it('keeps the other hardening headers on every path', () => {
    expect(rules['/*']).toMatchObject({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
  });

  it('opts the HTML, and only the HTML, out of Cloudflare rewriting', () => {
    expect(rules['/']['Cache-Control'].split(/\s*,\s*/)).toContain('no-transform');
    // no-transform disables compression, so it must not reach the JS and CSS.
    expect(rules['/*']).not.toHaveProperty('Cache-Control');
  });
});
