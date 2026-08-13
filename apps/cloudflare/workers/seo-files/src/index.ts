interface Env {
  MAIN_SITE_URL: string;
  STATIC_SITE_ORIGIN: string;
}

function xmlResponse(body: string): Response {
  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=600',
      'x-content-type-options': 'nosniff',
    },
  });
}

function textResponse(body: string): Response {
  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=600',
      'x-content-type-options': 'nosniff',
    },
  });
}

function sitemapError(message: string): Response {
  return new Response(message, {
    status: 502,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function renderRobots(mainSiteUrl: string): string {
  return `User-agent: *
Allow: /

Sitemap: ${mainSiteUrl}/sitemap.xml
`;
}

async function fetchMainSitemap(env: Env): Promise<Response> {
  const originUrl = new URL('/sitemap.xml', `${env.STATIC_SITE_ORIGIN.replace(/\/$/, '')}/`);
  let upstream: Response;
  try {
    upstream = await fetch(originUrl, {
      headers: {
        accept: 'application/xml,text/xml;q=0.9,*/*;q=0.1',
      },
    });
  } catch {
    return sitemapError('Sitemap origin unavailable');
  }

  if (!upstream.ok) {
    return sitemapError('Sitemap origin unavailable');
  }

  const body = await upstream.text();
  const contentType = upstream.headers.get('content-type') || '';
  const locations = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const canonicalPrefix = `${env.MAIN_SITE_URL.replace(/\/$/, '')}/`;
  const isValid =
    /^(?:application|text)\/xml(?:\s*;|$)/i.test(contentType) &&
    /^\s*<\?xml\b[^>]*>\s*<urlset\s+[^>]*xmlns=["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9["'][^>]*>/i.test(body) &&
    /<\/urlset>\s*$/i.test(body) &&
    locations.length > 0 &&
    locations.length === new Set(locations).size &&
    locations.every((location) => location === env.MAIN_SITE_URL || location.startsWith(canonicalPrefix));

  if (!isValid) {
    return sitemapError('Invalid sitemap origin response');
  }

  return xmlResponse(body);
}

function renderSitemapIndex(mainSiteUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${mainSiteUrl}/sitemap.xml</loc>
  </sitemap>
</sitemapindex>`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/robots.txt') {
      return textResponse(renderRobots(env.MAIN_SITE_URL));
    }

    if (url.pathname === '/sitemap.xml') {
      return fetchMainSitemap(env);
    }

    if (url.pathname === '/sitemap-index.xml') {
      return xmlResponse(renderSitemapIndex(env.MAIN_SITE_URL));
    }

    return new Response('Not found', { status: 404 });
  },
};
