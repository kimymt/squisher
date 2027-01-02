import { describe, expect, it } from 'vitest';
import { parseHeaders, refreshShellOnHeaderChange } from '../tools/pages-headers';

describe('parseHeaders', () => {
  it('groups headers by path, skips comments and keeps colons in values', () => {
    const text = "# note\n/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: img-src 'self' blob:\n\n/\n  Cache-Control: no-transform\n";
    expect(parseHeaders(text)).toEqual({
      '/*': { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "img-src 'self' blob:" },
      '/': { 'Cache-Control': 'no-transform' },
    });
  });

  it('rejects a header without a path and a line without a colon', () => {
    expect(() => parseHeaders('  X-Frame-Options: DENY')).toThrow('Malformed');
    expect(() => parseHeaders('/*\n  X-Frame-Options DENY')).toThrow('Malformed');
  });
});

describe('refreshShellOnHeaderChange', () => {
  const entries = () => [
    { url: 'index.html', revision: 'content-hash', size: 1 },
    { url: 'assets/index-abc.js', revision: null, size: 2 },
  ];
  const shellRevision = (headers: string, revision = 'content-hash') =>
    refreshShellOnHeaderChange(headers)([{ url: 'index.html', revision }]).manifest[0].revision;

  it('changes the index.html revision when either the headers or the content change', () => {
    expect(shellRevision('a')).toBe(shellRevision('a'));
    expect(shellRevision('b')).not.toBe(shellRevision('a'));
    expect(shellRevision('a', 'new-content-hash')).not.toBe(shellRevision('a'));
  });

  it('leaves every other entry untouched', () => {
    const { manifest } = refreshShellOnHeaderChange('a')(entries());
    expect(manifest).toHaveLength(2);
    expect(manifest[0]).toMatchObject({ url: 'index.html', size: 1 });
    expect(manifest[1]).toEqual(entries()[1]);
  });

  it('fails the build if index.html is no longer precached', () => {
    expect(() => refreshShellOnHeaderChange('a')([{ url: 'app.html', revision: 'x' }])).toThrow('index.html');
  });
});
