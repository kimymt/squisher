import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseHeaders, type HeaderRules } from '../tools/pages-headers';

interface Release { assets: Map<string, Buffer>; headers: HeaderRules }

const loadRelease = (root: string): Release => {
  const assets = new Map<string, Buffer>();
  const collect = (dir: string, prefix = '') => {
    for (const entry of readdirSync(dir, {withFileTypes:true})) {
      const url = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) collect(join(dir, entry.name), url);
      else assets.set(url, readFileSync(join(dir, entry.name)));
    }
  };
  collect(root);
  return {assets, headers: parseHeaders(readFileSync(join(root, '_headers'), 'utf8'))};
};

// Builds the current source with a different _headers, outside the working tree.
const buildWithHeaders = (edit: (headers: string) => string): Release => {
  const dir = mkdtempSync(join(tmpdir(), 'squisher-release-'));
  try {
    for (const name of ['index.html', 'package.json', 'tsconfig.json', 'vite.config.ts', 'public', 'src', 'tools'])
      cpSync(name, join(dir, name), {recursive:true});
    symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'dir');
    const file = join(dir, 'public/_headers');
    writeFileSync(file, edit(readFileSync(file, 'utf8')));
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {cwd: dir, stdio: 'pipe'});
    return loadRelease(join(dir, 'dist'));
  } finally { rmSync(dir, {recursive:true, force:true}); }
};

let server: Server;
let origin: string;
let release: Release;
test.beforeEach(() => { release = loadRelease('dist'); });
test.beforeAll(async () => {
  server = createServer((request,response) => {
    const path = new URL(request.url!, 'http://localhost').pathname;
    // Cloudflare Pages redirects /index.html, the URL the service worker caches, to /.
    if (path === '/index.html') { response.writeHead(308, {Location:'/'}).end(); return; }
    const file = path === '/' ? '/index.html' : path;
    const body = release.assets.get(file);
    const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html' : file.endsWith('.webmanifest') ? 'application/manifest+json' : file.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    response.writeHead(body ? 200 : 404, {...release.headers['/*'], ...release.headers[path], 'Content-Type':type});
    response.end(body);
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  const address = server.address() as {port:number};
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

test('production CSP permits compression, thumbnails and offline PWA', async ({page, context}) => {
  const violations: string[] = [];
  page.on('console', msg => { if (/violates.*Content Security Policy/i.test(msg.text())) violations.push(msg.text()); });
  await page.goto(origin);
  await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/sample.jpg');
  await expect(page.locator('.file-row.completed')).toHaveCount(1);
  await expect(page.locator('img.file-thumb')).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator('.empty-card')).toBeVisible();
  } finally { await context.setOffline(false); }
  expect(violations).toEqual([]);
});

test('oversized pixel count is rejected before browser decode', async ({page}) => {
  await page.addInitScript(() => {
    (window as unknown as {decodes:number}).decodes = 0;
    const original = window.createImageBitmap;
    window.createImageBitmap = ((...args: Parameters<typeof original>) => {
      (window as unknown as {decodes:number}).decodes++;
      return original(...args);
    }) as typeof original;
  });
  await page.goto(origin);
  const header = Buffer.alloc(33);
  Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]).copy(header);
  header.writeUInt32BE(10000,16); header.writeUInt32BE(10000,20);
  await page.locator('input[type=file]').first().setInputFiles({name:'large.png',mimeType:'image/png',buffer:header});
  await expect(page.locator('.file-error')).toContainText('5000万');
  expect(await page.evaluate(() => (window as unknown as {decodes:number}).decodes)).toBe(0);
});

test('a headers-only release reaches a client that already has the service worker', async ({page}) => {
  const next = buildWithHeaders(headers => headers.replace("frame-ancestors 'none'", "frame-ancestors 'none'; frame-src 'none'"));
  expect(next.assets.get('/index.html')).toEqual(release.assets.get('/index.html'));
  const relaunch = async () => {
    const response = (await page.reload())!;
    return {fromServiceWorker: response.fromServiceWorker(), csp: response.headers()['content-security-policy']};
  };
  await page.goto(origin);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  expect(await relaunch()).toEqual({fromServiceWorker: true, csp: release.headers['/*']['Content-Security-Policy']});

  release = next;
  // Wait for the new worker to take over before relaunching: a reload during the switch can be aborted.
  const controller = await page.evaluateHandle(() => navigator.serviceWorker.controller);
  await expect.poll(() => page.evaluate(async previous => {
    await (await navigator.serviceWorker.ready).update();
    return navigator.serviceWorker.controller !== previous;
  }, controller), {timeout: 15_000}).toBe(true);
  expect(await relaunch()).toEqual({fromServiceWorker: true, csp: next.headers['/*']['Content-Security-Policy']});
});

test('the audit job names every workbox module that ships in the service worker', () => {
  const worker = [...release.assets].filter(([url]) => /^\/(workbox-.*|sw)\.js$/.test(url)).map(([, body]) => body.toString()).join('\n');
  const shipped = [...new Set([...worker.matchAll(/workbox:([a-z-]+):/g)].map(match => `"workbox-${match[1]}"`))];
  expect(shipped).toContain('"workbox-precaching"');
  const workflow = readFileSync('.github/workflows/test.yml', 'utf8');
  expect(shipped.filter(name => !workflow.includes(name))).toEqual([]);
});
