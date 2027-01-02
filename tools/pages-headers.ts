import { createHash } from 'node:crypto';

/** Path pattern → header name → value. */
export type HeaderRules = Record<string, Record<string, string>>;

/** Parses the part of the Cloudflare Pages `_headers` format that public/_headers uses. */
export const parseHeaders = (text: string): HeaderRules => {
  const rules: HeaderRules = {};
  let current: Record<string, string> | undefined;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (/^\S/.test(line)) {
      current = rules[line.trim()] = {};
      continue;
    }
    const colon = line.indexOf(':');
    if (!current || colon < 0) throw new Error(`Malformed _headers line: ${line}`);
    current[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return rules;
};

/**
 * Workbox manifest transform that makes the service worker refresh index.html
 * whenever `_headers` changes.
 *
 * The service worker caches index.html together with its response headers and
 * fetches it again only when its revision changes. By default the revision
 * covers the file content alone, so after a headers-only release installed
 * clients would keep launching with the old CSP.
 */
export const refreshShellOnHeaderChange =
  (headers: string) =>
  <T extends { url: string; revision: string | null }>(entries: T[]): { manifest: T[] } => {
    if (!entries.some((entry) => entry.url === 'index.html'))
      throw new Error('index.html is missing from the precache manifest');
    return {
      manifest: entries.map((entry) =>
        entry.url === 'index.html'
          ? {
              ...entry,
              revision: createHash('sha256')
                .update(`${entry.revision}\n${headers}`)
                .digest('hex')
                .slice(0, 32),
            }
          : entry
      ),
    };
  };
