import { applySecurityHeaders } from '../../shared/security-headers';
import { logEdgeRequestTelemetry } from '../../shared/request-telemetry';

interface Env {
  ROOT_SITE_ORIGIN: string;
  AUTONOMOUS_DB: D1Database;
}

const PASSTHROUGH_PREFIXES = ['/guide', '/kommune'];
const PASSTHROUGH_EXACT = ['/robots.txt', '/sitemap.xml', '/sitemap-index.xml'];
const CANONICAL_HOST = 'www.kurs.ing';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const incomingUrl = new URL(request.url);

    if (shouldPassthrough(incomingUrl.pathname)) {
      return fetch(request);
    }

    // The apex host is a compatibility entry point, not the storefront origin.
    // Redirect ordinary app, API, asset, course, and media requests to the
    // canonical host instead of proxying them to the migration Pages origin.
    // That origin can return an HTML fallback for missing assets, which makes
    // browsers report a misleading course-load failure. A fixed hostname is
    // used deliberately so the incoming Host header cannot influence the
    // redirect target. 308 preserves POST semantics for API callers.
    // Clone the parsed request URL before replacing its host. Building a URL
    // from a pathname string would treat a path beginning with `//` as an
    // authority and could create an unintended open redirect.
    const targetUrl = new URL(incomingUrl.toString());
    targetUrl.protocol = 'https:';
    targetUrl.hostname = CANONICAL_HOST;
    targetUrl.port = '';
    targetUrl.username = '';
    targetUrl.password = '';
    const headers = applySecurityHeaders(new Headers({
      location: targetUrl.toString(),
      'cache-control': 'no-store',
      'x-emdash-root-proxy': 'apex-site',
    }));
    const response = new Response(null, {
      status: 308,
      statusText: 'Permanent Redirect',
      headers,
    });
    ctx.waitUntil(
      logEdgeRequestTelemetry(env, {
        siteKey: 'kurs-ing',
        conceptKey: 'root',
        request,
        statusCode: response.status,
      }),
    );
    return response;
  },
};

function shouldPassthrough(pathname: string): boolean {
  if (PASSTHROUGH_EXACT.includes(pathname)) return true;
  return PASSTHROUGH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
