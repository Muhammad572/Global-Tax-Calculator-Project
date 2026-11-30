# stats-api: Factory app stats (Cloudflare Worker + D1)

Private first-party events API at `https://stats.tinytools.live`. Apps (Android, iOS, Roku, tvOS) send batched,
anonymous counters; the Worker stores **daily totals per app**. No IP, device id, ad id or stack traces are stored.
Deliberately **outside** the site's npm workspaces (`packages/*`) so it can never affect the TinyTools build or lockfile.

| Route | Auth | Purpose |
|---|---|---|
| `POST /v1/events` | headers `x-app-id` + `x-app-key` (per app, write-only) | one batch: `{"platform","version","events":[{"e","n","v","t"}]}` |
| `GET /v1/stats?days=7&app=<id>` | `Authorization: Bearer <READ_TOKEN>` | totals for the private dashboard |
| `GET /dashboard`, `GET /dashboard/data` | Cloudflare Access login (your email code) **and** a verified Access JWT in the Worker | the private dashboard page and its data |
| `GET /health` | none | liveness |

Events allowed: see `src/config.ts` (change there and in the apps together). Limits: 4 KB body, 40 events, 3000
requests/app/day, 1000 counter rows/app/day.

## Dashboard (private)
`https://stats.tinytools.live/dashboard`, behind Cloudflare Access (Zero Trust, application "Factory Stats", paths `dashboard` and
`dashboard/*`, policy: allow only the owner's email). The Worker re-checks the signed Access token (`src/access.ts`: RS256 signature,
issuer, audience, expiry), so a misconfigured Access policy still cannot expose data. It returns 404 until `ACCESS_TEAM_DOMAIN` and
`ACCESS_AUD` (public identifiers, in `wrangler.toml`) are set. Access must **not** cover `/v1/events` (apps) or `/v1/stats` (command line).
The page is one self-contained file under a strict CSP with a per-response nonce; data is inserted with `textContent`, never `innerHTML`.
`/v1/stats?days=N&app=<id>&daily=1` returns totals per app/platform/version/event/tag (add `daily=1` to split by day).

## Add an app
1. `npm run make-key` prints a key (goes in the app's build config, never git) and its sha256.
2. Add `"<app-id>": "<sha256>"` to the `APP_KEYS` JSON secret and re-set it: `printf '{...}' | npx wrangler secret put APP_KEYS`
   (the secret holds every app's hash, so include the existing ones). Remove an app's entry to cut it off instantly.
3. Keep keys in `~/Documents/keys/factory-stats.env` (outside the repo).

## Develop / deploy
`npm install`, `npm test`, `npm run typecheck`. Local run: put `APP_KEYS` / `READ_TOKEN` in `.dev.vars` (git-ignored),
`npm run db:local`, `npm run dev`. Deploy: `npm run deploy`. Secrets live only in Cloudflare (`wrangler secret put`).
D1 migrations: `npx wrangler d1 migrations apply stats --remote`.

First sender: Fruit Shoot (`FSStats.cs`). Crash rate / ANR per app comes from the Play Reporting API, not from here.
