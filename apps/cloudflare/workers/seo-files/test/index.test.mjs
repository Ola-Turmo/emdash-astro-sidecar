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
const env = { MAIN_SITE_URL: 'https://www.kurs.ing' };

test('robots allows crawling noindex routes and references the canonical sitemap', async () => {
  const response = await worker.fetch(new Request('https://www.kurs.ing/robots.txt'), env);
  const body = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/plain/);
  assert.match(body, /^User-agent: \*\nAllow: \/\n/m);
  assert.doesNotMatch(body, /Disallow:\s*\/min-side/i);
  assert.match(body, /Sitemap: https:\/\/www\.kurs\.ing\/sitemap\.xml/);
});

test('main sitemap contains 28 unique canonical URLs including the methods page', async () => {
  const response = await worker.fetch(new Request('https://www.kurs.ing/sitemap.xml'), env);
  const body = await response.text();
  const locations = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/xml/);
  assert.equal(locations.length, 28);
  assert.equal(new Set(locations).size, 28);
  assert.ok(locations.every((location) => location.startsWith('https://www.kurs.ing/')));
  assert.ok(locations.includes('https://www.kurs.ing/metode-og-kilder'));
  assert.ok(!locations.some((location) => location.includes('/min-side')));
});

test('worker keeps the sitemap index and unknown-route behavior intact', async () => {
  const indexResponse = await worker.fetch(new Request('https://www.kurs.ing/sitemap-index.xml'), env);
  assert.match(await indexResponse.text(), /<loc>https:\/\/www\.kurs\.ing\/sitemap\.xml<\/loc>/);

  const missingResponse = await worker.fetch(new Request('https://www.kurs.ing/not-owned'), env);
  assert.equal(missingResponse.status, 404);
});
