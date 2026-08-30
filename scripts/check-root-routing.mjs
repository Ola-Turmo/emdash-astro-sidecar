#!/usr/bin/env node

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readUtf8, failIfFindings } from './lib/repo-utils.mjs';

const repoRoot = process.cwd();
const args = process.argv.slice(2);
const runLiveChecks = args.includes('--live');
const findings = [];

const siteProfilesModuleUrl = pathToFileURL(path.join(repoRoot, 'apps/blog/site-profiles.mjs')).href;
const { resolveActiveSiteRuntime } = await import(siteProfilesModuleUrl);
const runtime = resolveActiveSiteRuntime(process.env);
const { site } = runtime;

if (!site.rootRouting) {
  console.log('Root routing guard skipped: active site has no root routing configuration');
  process.exit(0);
}

const routerWorkerPath = path.join(repoRoot, 'apps/cloudflare/workers/router-worker/src/index.ts');
const routerWranglerPath = path.join(repoRoot, 'apps/cloudflare/workers/router-worker/wrangler.toml');
const apexWorkerPath = path.join(repoRoot, 'apps/cloudflare/workers/apex-site-proxy/src/index.ts');
const apexWranglerPath = path.join(repoRoot, 'apps/cloudflare/workers/apex-site-proxy/wrangler.toml');

const routerWorkerSource = await readUtf8(routerWorkerPath);
const routerWranglerSource = await readUtf8(routerWranglerPath);
const apexWorkerSource = await readUtf8(apexWorkerPath);
const apexWranglerSource = await readUtf8(apexWranglerPath);

const conceptBasePaths = Object.values(site.concepts).map((concept) => concept.basePath);
const expectedExactBypassPaths = site.rootRouting.exactBypassPaths ?? [];

for (const basePath of conceptBasePaths) {
  if (!routerWorkerSource.includes(`'${basePath}'`) && !routerWorkerSource.includes(`"${basePath}"`)) {
    findings.push(`router-worker must bypass concept base path ${basePath}`);
  }
  if (!apexWorkerSource.includes(`'${basePath}'`) && !apexWorkerSource.includes(`"${basePath}"`)) {
    findings.push(`apex-site-proxy must bypass concept base path ${basePath}`);
  }
}

for (const exactPath of expectedExactBypassPaths) {
  if (!routerWorkerSource.includes(`'${exactPath}'`) && !routerWorkerSource.includes(`"${exactPath}"`)) {
    findings.push(`router-worker must bypass exact path ${exactPath}`);
  }
  if (!apexWorkerSource.includes(`'${exactPath}'`) && !apexWorkerSource.includes(`"${exactPath}"`)) {
    findings.push(`apex-site-proxy must bypass exact path ${exactPath}`);
  }
}

if (!routerWranglerSource.includes(`ROOT_SITE_ORIGIN = "${site.rootRouting.rootOrigin}"`)) {
  findings.push(`router-worker ROOT_SITE_ORIGIN must match ${site.rootRouting.rootOrigin}`);
}

if (!apexWranglerSource.includes(`ROOT_SITE_ORIGIN = "${site.rootRouting.rootOrigin}"`)) {
  findings.push(`apex-site-proxy ROOT_SITE_ORIGIN must match ${site.rootRouting.rootOrigin}`);
}

if (!routerWranglerSource.includes('name = "router-worker"')) {
  findings.push('router-worker wrangler config must keep the live worker name "router-worker"');
}

const hostname = new URL(site.brand.mainSiteUrl).hostname.replace(/^www\./, '');
const wwwHostname = new URL(site.brand.mainSiteUrl).hostname;
if (!routerWranglerSource.includes(`pattern = "${wwwHostname}/*"`)) {
  findings.push(`router-worker route must include ${wwwHostname}/*`);
}

if (!apexWranglerSource.includes(`pattern = "${hostname}/*"`)) {
  findings.push(`apex-site-proxy route must include ${hostname}/*`);
}

if (runLiveChecks) {
  await runLiveAssertions(site, findings);
}

failIfFindings(findings, 'Root routing guard failed');
console.log(`Root routing guard passed${runLiveChecks ? ' (live + static)' : ' (static)'}`);

async function runLiveAssertions(activeSite, outputFindings) {
  const wwwUrl = activeSite.brand.mainSiteUrl;
  const apexUrl = wwwUrl.replace('https://www.', 'https://');
  const [wwwResponse, apexResponse] = await Promise.all([
    fetch(wwwUrl),
    fetch(apexUrl, { redirect: 'manual' }),
  ]);

  if (wwwResponse.status !== 200) {
    outputFindings.push(`www root live check returned HTTP ${wwwResponse.status}`);
  }

  if (![301, 308].includes(apexResponse.status)) {
    outputFindings.push(`apex root must redirect to canonical www host, got HTTP ${apexResponse.status}`);
  } else {
    const location = apexResponse.headers.get('location');
    const expectedLocation = new URL(apexUrl);
    expectedLocation.hostname = new URL(wwwUrl).hostname;
    if (location !== expectedLocation.toString()) {
      outputFindings.push(`apex root redirect must target ${expectedLocation}, got ${location ?? '(missing)'}`);
    }
  }

  const wwwHtml = await wwwResponse.text();
  const apexHtml = apexResponse.status === 200 ? await apexResponse.text() : '';
  const rootTitle = extractTitle(wwwHtml);

  for (const marker of activeSite.rootRouting.forbiddenMarkers ?? []) {
    if (wwwHtml.includes(marker)) {
      outputFindings.push(`www root contains forbidden concept marker: ${marker}`);
    }
    if (apexHtml.includes(marker)) {
      outputFindings.push(`apex root contains forbidden concept marker: ${marker}`);
    }
  }

  for (const concept of Object.values(activeSite.concepts)) {
    // The guide root is intentionally redirected by the sidecar to the main
    // course directory. Validate its configured flagship page instead; this
    // keeps the routing gate aligned with the site's declared release target.
    // The root redirect itself is covered by the dedicated route probes.
    const conceptUrl = concept.key === 'guide'
      ? (concept.quality?.flagshipUrls?.[1] ?? concept.quality?.flagshipUrls?.[0] ?? new URL(concept.basePath, activeSite.brand.mainSiteUrl).toString())
      : new URL(concept.basePath, activeSite.brand.mainSiteUrl).toString();
    const conceptResponse = await fetch(conceptUrl);

    if (conceptResponse.status !== 200) {
      outputFindings.push(`${concept.key} concept live check returned HTTP ${conceptResponse.status}`);
      continue;
    }

    const conceptHtml = await conceptResponse.text();
    const conceptTitle = extractTitle(conceptHtml);
    const canonicalHref = extractCanonicalHref(conceptHtml);
    const ogSiteName = extractMetaProperty(conceptHtml, 'og:site_name');

    if (rootTitle && conceptTitle === rootTitle) {
      outputFindings.push(`${concept.key} concept page appears to be serving the root title instead of concept content`);
    }

    const expectedConceptPrefix = new URL(concept.basePath, activeSite.brand.mainSiteUrl).toString();
    if (canonicalHref && !canonicalHref.startsWith(expectedConceptPrefix)) {
      outputFindings.push(`${concept.key} concept canonical must stay under ${expectedConceptPrefix}, got ${canonicalHref}`);
    }

    if (ogSiteName && ogSiteName !== concept.siteName) {
      outputFindings.push(`${concept.key} concept og:site_name must be ${concept.siteName}, got ${ogSiteName}`);
    }
  }

  await assertCanonicalAssetRedirects(apexUrl, wwwUrl, outputFindings);
}

async function assertCanonicalAssetRedirects(apexRootUrl, wwwRootUrl, outputFindings) {
  const probes = [
    '/assets/pages/my-courses-screen.js?root-routing-probe=1',
    '/assets/course-releases/etablerer-2026-08-30-complete-content-r1.json?root-routing-probe=1',
    '/courses/etablerer/90e3505d-e5fa-4ec8-87a5-c74bc0ce8209/2026.02.16/etablerer_lydbok_2026.02.16.mp3?root-routing-probe=1',
    '/courses/skjenkebevilling-kunnskapsprove/232505db-0fef-4d96-9aee-d3a749420109/2026.02.16/skjenkebevilling-kunnskapsprove_lydbok_2026.02.16.mp3?root-routing-probe=1',
    '/courses/salgsbevilling-kunnskapsprove/ea0f9fe2-4e2a-4de8-8cd3-1aee1b68c643/2026.02.16/salgsbevilling-kunnskapsprove_lydbok_2026.02.16.mp3?root-routing-probe=1',
  ];

  for (const path of probes) {
    const apexProbeUrl = new URL(path, apexRootUrl);
    const expectedUrl = new URL(path, wwwRootUrl).toString();
    const response = await fetch(apexProbeUrl, { redirect: 'manual' });
    if (![301, 308].includes(response.status)) {
      outputFindings.push(`apex asset ${path} must redirect, got HTTP ${response.status}`);
      continue;
    }
    if (response.headers.get('location') !== expectedUrl) {
      outputFindings.push(
        `apex asset ${path} must preserve path/query at ${expectedUrl}, got ${response.headers.get('location') ?? '(missing)'}`,
      );
    }

    const canonicalResponse = await fetch(expectedUrl);
    if (canonicalResponse.status !== 200) {
      outputFindings.push(`canonical asset ${path} returned HTTP ${canonicalResponse.status}`);
    }
  }
}

function extractTitle(html) {
  return html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
}

function extractCanonicalHref(html) {
  const match =
    html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ??
    html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  return match?.[1] ?? '';
}

function extractMetaProperty(html, propertyName) {
  const escapedProperty = propertyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match =
    html.match(new RegExp(`<meta[^>]+property=["']${escapedProperty}["'][^>]+content=["']([^"']+)["']`, 'i')) ??
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escapedProperty}["']`, 'i'));
  return match?.[1] ?? '';
}
