# Deployment

## Recommended Production Shape

Use:

1. Cloudflare Pages for the static Astro build
2. A small Worker for the host-site mount path

This is the correct shape when the blog lives under a host path such as:

- `/guide/`
- `/blog/`
- `/academy/`

## Pages Deployment

Operator preference for this repo:

- use the Wrangler CLI directly for Cloudflare deploy, worker, and secret operations
- do not stop to ask whether Wrangler should be used for normal Cloudflare work here

Before any Cloudflare deploy or secret sync, verify the local Wrangler auth path:

```bash
pnpm cloudflare:check-auth
```

Root routing now has its own hard guard:

```bash
pnpm qa:root-routing
pnpm qa:root-routing -- --live
```

The static check verifies the committed worker configs. The live check asserts that:

- `https://www.kurs.ing/` still serves the real landing page
- `https://kurs.ing/` still serves the real landing page
- root hosts do not contain kommune-specific markers
- `/kommune` still resolves as its own concept

This repo now treats Cloudflare auth in this order:

1. a valid `CLOUDFLARE_API_TOKEN` if you intentionally set one
2. otherwise the local Wrangler OAuth session
3. if a bad `CLOUDFLARE_API_TOKEN` is present but local OAuth works, the deploy scripts automatically ignore the bad env token and continue with OAuth

That prevents the previous failure mode where a stale or invalid env token silently overrode a healthy local Wrangler login.

Select the active site and concept before building when this repo hosts more than one mounted surface:

```bash
$env:EMDASH_SITE_KEY='kurs-ing'
$env:EMDASH_CONCEPT_KEY='guide'
```

Build first:

```bash
pnpm --filter @emdash/blog build
```

Deploy the generated `dist` folder:

```bash
cd apps/blog
pnpm exec wrangler pages deploy dist --project-name=<pages-project> --branch=<branch> --commit-dirty=true
```

After building the active concept, sync the feed and sitemap artifacts into that concept's route worker:

```bash
pnpm sync:concept-seo
```

Important:

- `apps/blog/wrangler.jsonc` must include `pages_build_output_dir: "dist"`
- the project name in `apps/blog/wrangler.jsonc` and `apps/blog/deploy.ts` must match the real Pages project

## Route Worker Deployment

When the active concept is mounted under a subpath, deploy the concept-specific route worker:

```bash
cd apps/cloudflare/workers/<concept-worker>
npx wrangler deploy
```

Current route workers:

- `apps/cloudflare/workers/guide-proxy/src/index.ts`
- `apps/cloudflare/workers/kommune-proxy/src/index.ts`
- `apps/cloudflare/workers/router-worker/src/index.ts`
- `apps/cloudflare/workers/apex-site-proxy/src/index.ts`

Key rule:

- strip the mount prefix before requesting the Pages origin
- serve concept-local `rss.xml`, `sitemap.xml`, and `robots.txt` from synced artifacts so feed correctness does not depend on stale Pages XML behavior
- redirect legacy top-level content paths such as `/blog/*` to the mounted sidecar path when old host pages still exist
- block `/guide/preview/*` from public access
- keep the root host worker isolated from `/guide` and `/kommune` so concept deploys cannot take over the real landing page again

The root host is now protected by two dedicated workers:

- `router-worker` for `www.kurs.ing/*`
- `kurs-ing-apex-site-proxy` for `kurs.ing/*`

`router-worker` serves the canonical `www.kurs.ing` storefront. The apex
compatibility worker does not proxy ordinary requests to the migration origin:
it returns a `308` redirect to the matching `https://www.kurs.ing` URL, preserving
the path and query string. This includes app, API, JavaScript, JSON, course-book,
and audiobook paths, so an old apex URL cannot receive an HTML fallback from
`new.kurs.ing`. The redirect is `no-store` and uses a fixed canonical hostname.

The apex worker explicitly bypasses these sidecar/SEO paths, which remain owned
by their existing route workers:

- `/guide`
- `/kommune`
- `/robots.txt`
- `/sitemap.xml`
- `/sitemap-index.xml`

`apps/blog/deploy.ts` now runs the live root-routing guard after Pages deployment, so a concept deploy fails fast if it hijacks the main landing page.

Example:

- incoming request: `https://www.example.com/guide/_astro/app.css`
- origin request must become: `https://<pages-alias>/_astro/app.css`

Not:

- `https://<pages-alias>/guide/_astro/app.css`

If you get that wrong, CSS requests return HTML and the live site appears unstyled.

## Current Repo Defaults

Current concept-aware settings are stored in:

- `apps/blog/src/site-config.ts`
- `apps/blog/site-profiles.mjs`

Those files include:

- concept-specific Pages project name
- concept-specific Pages preview alias
- concept-specific route worker name and worker directory

## Deploy Script

There is a convenience script at:

- `apps/blog/deploy.ts`

It now assumes:

- Astro output lives in `dist`
- the active concept decides which Pages project receives the deploy

## Autonomous Stack Deployment

The autonomous layer now has its own reusable deployment path.

Registry:

- `docs/autonomous-worker-registry.json`

Environment contract check:

```bash
pnpm autonomous:check-env
```

Deploy only route workers:

```bash
pnpm autonomous:deploy-workers -- --kind=route
```

Deploy autonomous control-plane workers:

```bash
pnpm autonomous:deploy-workers -- --kind=control-plane
```

That registry now includes `metrics-worker`, which is the first Cloudflare-native telemetry ingestion worker for Search Console, CrUX, Bing, and IndexNow.

Sync worker secrets directly to Cloudflare without GitHub:

```bash
pnpm cloudflare:check-auth
pnpm cloudflare:sync-secrets -- --worker=draft-worker
pnpm cloudflare:sync-secrets -- --worker=content-api --rotate-content-api-token
```

That script now uses `wrangler secret put` directly, so the operational source of truth lives in Cloudflare rather than in GitHub Actions and it does not depend on manually reusing the raw OAuth token as an API bearer.

The GitHub workflow at `.github/workflows/cloudflare-deploy.yml` now uses the same registry-driven path instead of hardcoding only the old workers.

## Autonomous Materialization And Release

The publication handoff is now:

1. `publish-worker` creates publication artifacts in D1
2. `content-api` exposes bounded pending materializations and a review queue
3. `materialize-publications.mjs` writes approved MDX into the Astro content tree
4. the same script can optionally run `pnpm verify`, deploy, audit, and mark artifacts as deployed

Examples:

```bash
pnpm materialize:publications -- --limit 3
pnpm materialize:publications -- --apply --verify
pnpm materialize:publications -- --apply --verify --audit --deploy=preview
pnpm materialize:publications -- --apply --verify --audit --deploy=production
```

If you want a review gate before publish, use the Cloudflare-side review endpoints exposed by `content-api`:

- `GET /review/drafts`
- `GET /review/ui`
- `POST /review/approve`
- `POST /review/reject`
- `POST /review/approve-and-publish`

There is now also a lightweight operator dashboard and observability surface on Cloudflare:

- `GET /review/ui`
- `GET /observability/ui`
- `GET /observability/summary`

If `CONTENT_API_TOKEN` is configured, open the browser UI with `?token=<CONTENT_API_TOKEN>` or send the token in `Authorization: Bearer ...`.

## Cloudflare-Native Screenshot Audits

`browser-audit-worker` now supports real Browser Rendering screenshots through Cloudflare.

Examples:

```bash
curl "https://emdash-browser-audit-worker.ola-turmo.workers.dev?target=https://www.kurs.ing/guide/&screenshot=1"
curl -o guide-home.jpg "https://emdash-browser-audit-worker.ola-turmo.workers.dev?target=https://www.kurs.ing/guide/&screenshot=1&format=image"
```

The JSON audit response now includes:

- `auditMode`
- `screenshotCaptured`
- `screenshotSha256`
- `screenshotBytes`

To persist the audit into D1 for a host:

```bash
curl "https://emdash-browser-audit-worker.ola-turmo.workers.dev?target=https://www.kurs.ing/guide/&screenshot=1&persist=1&hostId=<host-id>"
```

`approve-and-publish` now performs the publish directly inside `content-api` against D1 and the shared publish engine, so it does not depend on a worker-to-worker network hop.

## Cloudflare-Only Publish Fallback

The guide worker now has a D1-backed fallback for published articles.

That means a draft can move through:

1. review
2. approval
3. publish-worker

and become live on the mounted `/guide/blog/...` URL even before the article has been materialized into the Astro repo and pushed through Pages.

The current shape is:

- Pages remains the primary source for static routes and normal article delivery
- `guide-proxy` falls back to `publication_edge_artifacts` in D1 for published slugs that are not yet in the static build
- those edge-served articles now use a richer Kurs.ing-styled shell, not just a bare HTML fallback
- edge-published articles are merged into the live `/guide/rss.xml` and `/guide/sitemap.xml` responses automatically

This reduces the local operational dependency for new article availability.

## Live Verification Checklist

After deployment, verify all of these:

1. `https://host/path/` returns `200`
2. `https://host/path/_astro/<asset>.css` returns `200` with `text/css`
3. `https://host/path/rss.xml` resolves
4. `https://host/path/sitemap.xml` resolves
5. HTML canonical URLs point at the mounted host path
6. page HTML matches the intended sidecar, not the old deployment
7. legacy `/blog/...` URLs redirect to the mounted path or return an intentional `404`
8. `pnpm audit:deployed` produces screenshots and analytics for every public route

## Branch / Alias Notes

Cloudflare Pages aliases matter.

Git branch names and Pages alias hostnames are separate things.

Operational rule:

- GitHub default branch for this repo is `main`
- local release work should be merged and pushed to `main`
- a Pages alias may still be named `master.<project>.pages.dev` for historical or operational reasons
- do not treat a Pages alias containing `master` as evidence that the repo should ship from the `master` branch

Before production pushes, confirm the branch explicitly:

```bash
git remote show origin
git branch --show-current
```

If the production branch on the Pages project is not the one you are actively deploying, you may need the route worker to point at a stable preview alias such as:

- `master.<project>.pages.dev`

That is acceptable as an operational workaround, but it should be documented and normalized later.

## Unsupported `wrangler.jsonc` Fields

Pages deployment will warn if you keep unsupported top-level fields in `apps/blog/wrangler.jsonc`.

Keep that file limited to supported Pages config plus the variables/bindings you actually use.
