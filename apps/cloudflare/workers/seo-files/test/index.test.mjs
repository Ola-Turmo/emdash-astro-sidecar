import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const sourceUrl = new URL('../src/index.ts', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`;
const worker = (await import(moduleUrl)).default;
const env = {
  MAIN_SITE_URL: 'https://www.kurs.ing',
  STATIC_SITE_ORIGIN: 'https://kurs-ing-static.pages.dev',
};

test('robots allows crawling noindex routes and references the canonical sitemap', async () => {
  const response = await worker.fetch(new Request('https://www.kurs.ing/robots.txt'), env);
  const body = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/plain/);
  assert.match(body, /^User-agent: \*\nAllow: \/\n/m);
  assert.doesNotMatch(body, /Disallow:\s*\/min-side/i);
  assert.match(body, /Sitemap: https:\/\/www\.kurs\.ing\/sitemap\.xml/);
});

test('main sitemap is proxied from the generated static-origin artifact', async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  let requestedUrl = '';
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://www.kurs.ing/</loc></url>
  <url><loc>https://www.kurs.ing/ressurser/bevillingsprover</loc></url>
</urlset>`, { status: 200, headers: { 'content-type': 'application/xml; charset=utf-8' } });
  };

  const response = await worker.fetch(new Request('https://www.kurs.ing/sitemap.xml'), env);
  const body = await response.text();

  assert.equal(requestedUrl, 'https://kurs-ing-static.pages.dev/sitemap.xml');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/xml/);
  assert.match(body, /https:\/\/www\.kurs\.ing\/ressurser\/bevillingsprover/);
});

test('main sitemap proxy rejects an invalid canonical host', async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/wrong-host</loc></url></urlset>', { status: 200, headers: { 'content-type': 'application/xml' } });

  const response = await worker.fetch(new Request('https://www.kurs.ing/sitemap.xml'), env);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('main sitemap proxy rejects HTML that merely contains a canonical loc', async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response('<html><body><loc>https://www.kurs.ing/not-a-sitemap</loc></body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });

  const response = await worker.fetch(new Request('https://www.kurs.ing/sitemap.xml'), env);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('main sitemap proxy returns a controlled error when the origin fails', async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () => {
    throw new Error('network unavailable');
  };

  const response = await worker.fetch(new Request('https://www.kurs.ing/sitemap.xml'), env);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('worker keeps the sitemap index and unknown-route behavior intact', async () => {
  const indexResponse = await worker.fetch(new Request('https://www.kurs.ing/sitemap-index.xml'), env);
  assert.match(await indexResponse.text(), /<loc>https:\/\/www\.kurs\.ing\/sitemap\.xml<\/loc>/);

  const missingResponse = await worker.fetch(new Request('https://www.kurs.ing/not-owned'), env);
  assert.equal(missingResponse.status, 404);
});
