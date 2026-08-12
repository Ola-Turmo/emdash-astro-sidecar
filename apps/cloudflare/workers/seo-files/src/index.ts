interface Env {
  MAIN_SITE_URL: string;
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

function renderRobots(mainSiteUrl: string): string {
  return `User-agent: *
Allow: /
Disallow: /min-side

Sitemap: ${mainSiteUrl}/sitemap.xml
`;
}

function renderMainSitemap(mainSiteUrl: string): string {
  const publicPaths = [
    '/',
    '/kurs',
    '/etablererproven',
    '/skjenkebevilling',
    '/salgsbevilling',
    '/kurs/servering-og-bevilling',
    '/kurs/mattrygghet-og-internkontroll',
    '/kurs/hms',
    '/kurs/kunstig-intelligens-for-skole',
    '/kurs/kunstig-intelligens-for-jurister',
    '/kurs/bevillingspakke',
    '/kurs/ik-mat-start',
    '/kurs/allergenhandtering',
    '/kurs/haccp-i-praksis',
    '/kurs/serveringsstedets-compliance-akademi',
    '/kurs/tobakkssalg-og-internkontroll',
    '/kurs/hms-kurs-for-ledere-og-arbeidsgivere',
    '/kurs/brannsikkerhet-for-serveringsbedrifter',
    '/kurs/ki-for-laerere-i-norsk-barneskole',
    '/kurs/ki-for-laerere-i-norsk-ungdomsskole',
    '/kurs/ki-for-laerere-i-norsk-videregaende-skole',
    '/kurs/ki-for-norske-advokater',
    '/kurs/ki-for-jurister-i-norsk-offentlig-virksomhet',
    '/kontakt-oss',
    '/kjopsbetingelser',
    '/personvern',
    '/informasjonskapsler',
  ];
  const pages = publicPaths.map((pathname) => new URL(pathname, `${mainSiteUrl}/`).toString());

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(
    (url) => `  <url>
    <loc>${url}</loc>
  </url>`,
  )
  .join('\n')}
</urlset>`;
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
      return xmlResponse(renderMainSitemap(env.MAIN_SITE_URL));
    }

    if (url.pathname === '/sitemap-index.xml') {
      return xmlResponse(renderSitemapIndex(env.MAIN_SITE_URL));
    }

    return new Response('Not found', { status: 404 });
  },
};
