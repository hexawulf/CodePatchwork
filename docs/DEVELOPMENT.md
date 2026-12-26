# Development, API Reference & Deployment

## Prerequisites

- **Node.js 24.12+** (`"engines": { "node": ">=24.12" }`)
- **PostgreSQL 16+**
- A Firebase project with Google Sign-In enabled and a Firebase Admin service account JSON file

## Local Setup

1. Clone and install dependencies:
   ```bash
   git clone https://github.com/hexawulf/CodePatchwork.git
   cd CodePatchwork
   npm ci --ignore-scripts
   ```

2. Create a `.env` file (see `.env.example`):
   ```env
   PORT=3001
   DATABASE_URL=postgresql://username:password@localhost:5432/codepatchwork
   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json
   LOG_DIR=./logs

   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=...
   VITE_FIREBASE_PROJECT_ID=...
   VITE_FIREBASE_STORAGE_BUCKET=...
   VITE_FIREBASE_MESSAGING_SENDER_ID=...
   VITE_FIREBASE_APP_ID=...
   ```

3. Push schema and apply performance indexes:
   ```bash
   npm run db:push
   psql "$DATABASE_URL" -f scripts/add-v2-indexes.sql
   ```

4. Start the development server:
   ```bash
   npm run dev
   ```

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Run Express + Vite dev middleware on `PORT` (default `3001`) |
| `npm run check` | TypeScript strict type-check (`tsc`) |
| `npm run lint` | Run ESLint 10 flat config across client, server, shared, and E2E |
| `npm test` | Run Vitest unit and route test suites (`server/`, `client/src/`, `tests/`) |
| `npm run test:cov` | Run Vitest with 80% line coverage floor (`server/` + `shared/`) and zero-skip assertion |
| `npm run test:int` | Run real PostgreSQL `DatabaseStorage` integration tests (`TEST_DATABASE_URL`) |
| `npm run test:e2e` | Run the Playwright smoke, demo and live-guard suites with zero-skip assertion |
| `npm run test:e2e:auth` | Run signed-in Playwright E2E suite against a `--mode e2e` build + emulator stub |
| `npm run test:e2e:live` | Run read-only Playwright E2E smoke suite against `https://codepatchwork.com` |
| `npm run build` | Build client (`dist/public/`) with split vendor chunks and bundle server (`dist/index.js`) |
| `npm run check:bundle` | Enforce the 215,000-byte gzip first-load JS budget on `dist/public/index.html` |
| `npm run check:leaks` | Scan tracked files and `dist/` for private IPs, home paths, and personal emails |
| `npm start` | Run the production bundle (`dist/index.js`) |
| `npm run db:push` | Push `shared/schema.ts` to PostgreSQL via `drizzle-kit` |

## API Overview

| Group | Endpoints |
|---|---|
| Health | `GET /api/health`, `GET /api/test` |
| Security | `GET /.well-known/security.txt`, `POST /api/csp-report` |
| Auth | `POST /api/auth/user`, `GET /api/auth/me`, `DELETE /api/auth/me` (body `{ "confirm": "delete my account" }`, needs a sign-in within the last 10 minutes) |
| Library & Meta | `GET /api/meta`, `GET /api/languages`, `GET /api/tags` |
| Snippets | `GET/POST /api/snippets` (`search`, `language`, `tag`, `favorites`, `visibility`, `limit`, `offset`), `GET/PUT/DELETE /api/snippets/:id`, `GET /api/snippets/:id/collections`, `POST /api/snippets/:id/favorite`, `POST /api/snippets/:id/share`, `POST /api/snippets/:id/publish` (body `{ "isPublic": true \| false }`, required), `GET /api/snippets/export`, `POST /api/snippets/import` |
| Public & Raw | `GET /api/public/snippets`, `GET /api/public/snippets/:id`, `GET /api/shared/:shareId`, `GET /api/shared/:shareId/raw` |
| Collections | `GET/POST /api/collections`, `GET/PUT/DELETE /api/collections/:id`, `GET /api/collections/:id/snippets`, `POST/DELETE /api/collections/:collectionId/snippets/:snippetId` |
| Comments | `GET/POST /api/snippets/:snippetId/comments`, `PUT/DELETE /api/comments/:id` |

Field limits and per-user quotas are defined once, in `shared/limits.ts`. A value over a limit is answered with 400, a full library with 409, and a database timeout with 503. `GET /api/public/snippets` returns at most 500 snippets or 5 MB of code per response; to read on, raise `offset` by the number of snippets received.

## Production Deployment (Lean Install)

Build first while devDependencies (`vite`, `esbuild`, `typescript`) are installed, then switch `node_modules` to production-only dependencies before reloading the server:

```bash
npm ci --ignore-scripts
npm run check
npm test
npm run build
npm ci --omit=dev --ignore-scripts
psql "$DATABASE_URL" -f scripts/add-v2-indexes.sql
pm2 reload codepatchwork --update-env
```

`dist/index.js` keeps dev-only Vite middleware behind a runtime dynamic import in `server/viteDev.ts`, so production runs cleanly with `--omit=dev`.

### Rollback Environment Switches

- `CSP_RELAXED=on` — enforces the `Content-Security-Policy` of 3.3.1 again (inline scripts and the wider Firebase hosts) and its `Cross-Origin-Opener-Policy`, and sends the current one as report-only. Use it if a Google sign-in fails with a CSP error.
- `CSP_ALLOW_EVAL=on` — like `CSP_RELAXED`, plus `'unsafe-eval'`.
  A blocked `apis.google.com/js/gen_204` is Google telemetry and harmless; every policy so far has blocked it.
- `CSP_REPORTS=off` — stops asking browsers to report violations (`CSP_REPORT_ONLY=off` still works).

### Firebase Service Account

The server checks ID tokens and looks up whether an account is still active, so the key in `GOOGLE_APPLICATION_CREDENTIALS` needs to read users and nothing else. Do not use the default Admin SDK key, which can create, change and delete every account. In Google Cloud, create a service account with only the **Firebase Authentication Viewer** role, create a JSON key for it, store the file outside the repository with mode `600`, and restart. The log then says `Firebase user lookup works`. Delete the old key after one real sign-in.

### Log

`LOG_DIR/codepatchwork.log` rotates at 10 MB and keeps 5 files. `audit` lines name the account by a hash. To find the account:

```sql
SELECT id FROM users WHERE left(encode(sha256(id::bytea), 'hex'), 12) = '<account>';
```
