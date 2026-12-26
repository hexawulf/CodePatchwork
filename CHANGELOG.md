# Changelog

All notable changes to CodePatchwork are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.4.0] — 2026-12-26

### Added
- **Delete account** in Settings → Account removes the profile, snippets, collections and comments at once, after a new Google sign-in (`DELETE /api/auth/me`).
- The owner of a snippet can delete comments of others on it. Comments have a delete button, and those by the owner of the snippet carry a **Snippet owner** badge.

### Security
- Disabled, deleted and signed-out-everywhere Firebase accounts lose access within a minute instead of an hour.
- The Content Security Policy no longer allows inline scripts, `www.gstatic.com`, `*.firebaseio.com` or `*.firebaseapp.com`. `CSP_RELAXED=on` restores the old policy without a rebuild.
- A page that opens CodePatchwork in a new tab can no longer send that tab to another address (`Cross-Origin-Opener-Policy: same-origin-allow-popups`).
- If the account cannot be loaded, the page says so and offers **Try again** and **Sign out**. It used to look signed out while the sign-in was still active.
- Page loads no longer use up the sign-in limit, so people behind one address cannot lock each other out. Only failed sign-ins count (200 per 15 minutes).
- Database and Firebase faults during sign-in are answered with 503 instead of 401. `/login` opens the Google window once instead of in a loop.
- Rate limits and the request log now run before the request body is read. The database lookup behind share pages is limited, and `/api/health` asks the database at most every 2 seconds.
- Sign-ins, failed sign-ins, deletions, imports and visibility changes are logged with a hash of the account. Errors are logged with their class and code, never with user data. The log is limited to 50 MB.
- Display names in comments are limited to 80 characters and lose control and text-direction characters.
- The development server answers only for localhost and IP addresses, never serves service-account files, and starts only with `NODE_ENV=development`. A refused request or a syntax error no longer stops it.
- Release tags must be signed with the maintainer's key, the release job uses no dependency cache, and the SBOM lists all production packages (39 were missing). CI and the documented build run no dependency install scripts. Dependabot waits 7 days before it proposes a version.
- gitleaks finds passwords in connection URLs, and `.gitignore` covers service-account files, keys and dumps.

### Fixed
- A NUL character in a text is answered with 400 instead of 500.

## [3.3.1] — 2026-12-26

### Security
- Editing a snippet sends its visibility only when you change it in the editor, so an edit on an out-of-date page can no longer publish a snippet that was made private elsewhere. Publishing from the editor now asks for confirmation.
- `POST /api/snippets/:id/publish` requires `isPublic` in the body. A request without it is refused instead of toggling the visibility.
- Imported snippets are private by default. The dialog shows how many are marked public in the file and publishes them only after an explicit opt-in.
- The server accepts only accounts with a verified email address, and the schema no longer requires email addresses to be unique.
- Create, update and import share one set of field limits (code: 100,000 characters). Comments and collections are limited as well, and search and filter values are bounded.
- Per-user quotas: 5,000 snippets, 500 public snippets and 50 MB of code.
- The public snippet list returns at most 500 snippets or 5 MB of code per response.
- Database statements stop after 10 seconds and waiting for a connection after 5 seconds. The API then answers 503.
- Very long code and very long lines are shown without syntax highlighting, and previews are shortened, so one snippet cannot freeze a page.
- API responses to signed-in callers are sent with `Cache-Control: no-store`.
- Share links encode the share id, and the client rejects API responses that are not JSON.

## [3.3.0] — 2026-12-26

### Added
- Signed-in **Public gallery** at `/explore` (and `/demo/explore`, redirecting to `/` when signed out) sharing the gallery filter bar and grid with the signed-out home page, with a **Yours** badge on owned cards, **Save a copy** (creating a private copy with the same title and a **View** toast action) for others' cards, a **Hide mine** switch, and automatic filter clearing when switching between Your Snippets and the gallery.
- Three synthetic community snippets in `/demo/explore` (appearing only in the gallery, zero network calls) and scoped `/api/meta?visibility=private|public` support in `demoApi.ts`.
- Command palette (`⌘K` / `Ctrl+K`) now filters across the entire snippet list before limiting results, labels each snippet as Private or Public, and adds **Go to Private**, **Go to Public**, and **Public gallery** actions.

### Security
- Clear the TanStack Query cache, abort in-flight queries, dismiss active toasts, and remount user-scoped providers whenever the signed-in account changes (sign-out, sign-in, or cross-tab account switch), preventing a previous user's cached or late-arriving private snippets from appearing in the next session while preserving open editor drafts across same-user token refreshes.
- Requests that are still running when the account changes no longer act on the next session: a late error could put the previous user's snippets back on screen, and the remaining batches of a running import were saved into the next user's account.
- `POST /api/snippets/:id/publish` accepts an optional `isPublic` value, and the app always sends it. **Make private** on an out-of-date page can no longer publish the snippet. Without a body the endpoint toggles as before.
- Redact owner-only `isFavorite` flags from public/shared snippet responses for non-owners, report `favorites: 0` on signed-out `/api/meta`, and set `Cache-Control: private, no-cache` on authenticated responses to `/api/public/snippets`, `/api/public/snippets/:id`, and `/api/meta`.

### Changed
- Added clear visibility-change safeguards: new snippet editor always defaults private and labels submit as **Save as private** / **Save as public** with matching toast confirmation; publishing asks in one shared confirmation dialog with Cancel focused; making a snippet private happens immediately with an idempotent **Undo** toast noting that existing share links stop working; single-flight locking prevents double-toggle races; and cards leaving the active tab update counts immediately and move focus to the next card or page heading.
- While a tab loads it never shows cards of the other visibility, and keyboard focus follows a card that moves between the groups on All.
- Renamed the signed-in start page to **Your Snippets** with URL-backed All / Private / Public visibility tabs (`/?visibility=private|public&favorites=1`), grouped Private-first and Public sections on All, explicit Private and Public icon+text badges on cards in grid and list views, grouped sidebar links (`Your Snippets` and `Discover`), visibility-scoped language/tag facets, tailored empty states with direct actions, and a single-row mobile filter toolbar.
- Attached `optionalAuthMiddleware` to `GET /api/public/snippets` and `GET /api/public/snippets/:id` so signed-in viewers receive accurate `isOwner` flags.
- Updated `GET /api/snippets?visibility=private` to match `ispublic IS NOT TRUE` (aligning NULL rows with private counts) and added signed-in `GET /api/meta?visibility=private|public` facet scoping while preserving full-library counts.

## [3.2.0] — 2026-12-26

### Added
- `/llms.txt`, a short plain-text guide to the site for AI search and agents (#53).

### Changed
- Updated 30 dependencies within their minor and patch ranges, including `firebase-admin` 14.7, Vite 8.4.4 and TypeScript 5.9.3 (#58), and esbuild to 0.28 (#51). Removed two unused storage methods (#54).
- Added MIT `LICENSE`, declared `"engines": { "node": ">=24.12" }`, updated Node/React/ESLint versions in `README.md` and `AGENTS.md`, moved API reference and lean `--omit=dev` deployment steps to `docs/DEVELOPMENT.md` (keeping `README.md` under 160 lines), and removed the superseded `INTEGRATION_TESTS.md` outline now covered by `e2e/signed-in.spec.ts` and `e2e/smoke.spec.ts`.

### Security
- Removed `'unsafe-eval'` from the enforcing `Content-Security-Policy` (`script-src`), with `CSP_ALLOW_EVAL=on` available as a zero-rebuild rollback switch; WEB-001 is fixed in code pending post-deploy Google popup sign-in verification in Chromium and Firefox.
- Tightened the `Content-Security-Policy-Report-Only` probe to also drop `'unsafe-inline'` and `https://*.firebaseio.com` from `script-src` for the next CSP hardening step.
- Served RFC 9116 `/.well-known/security.txt` as `text/plain` (`Contact: mailto:dev@0xwulf.dev`) and added `scripts/check-no-leaks.mjs` in CI to scan tracked files and `dist/` for private IPs, home paths, personal emails, and optional `LEAK_GUARD_HOSTNAMES`.

### CI & Release
- Gated `.github/workflows/release.yml` behind `verify` (`scripts/verify-release.sh` checking strict `vX.Y.Z` tag format, `origin/main` ancestry, `package.json` version parity, and non-empty `CHANGELOG.md` notes) and `gate` (reusable `.github/workflows/ci.yml` via `workflow_call`), restricting write permissions to `publish` only.
- Extracted release archive/SBOM/checksum generation into `scripts/build-release-assets.sh` and added the `Release dry run & production install` CI job with `npm audit --omit=dev` and `scripts/prod-install-smoke.sh`.
- Added signed-in Playwright E2E suite (`e2e/signed-in.spec.ts`) using Vite `--mode e2e` client stubs and a loopback `FIREBASE_AUTH_EMULATOR_HOST` lookup stub with zero server auth bypasses, plus a production guard refusing `FIREBASE_AUTH_EMULATOR_HOST` outside `NODE_ENV=test` and `scripts/check-prod-bundle.mjs` verifying no E2E stubs enter production `dist/`.
- Enforced zero-skip/zero-flaky gates (`e2e/assert-results.mjs`, `scripts/assert-vitest-results.mjs`, Playwright `retries: 0`, fail-closed PostgreSQL integration in CI), shared read-only live guard (`e2e/fixtures.ts` covering both `page` and `request`), 80% line coverage floor on `server/**` + `shared/**` with real 429 tests for all three rate limiters, and a 215,000-byte gzip first-load JS bundle budget (`scripts/check-bundle-budget.mjs`).

### Fixed
- Isolated dev-only Vite middleware into `server/viteDev.ts` using runtime `await import("vite")` and `loadConfigFromFile`, moving production static serving into `server/static.ts` so `dist/index.js` runs cleanly under `npm ci --omit=dev`.
- Batched JSON snippet imports on the client (`client/src/lib/importBatcher.ts`, `ImportExportDialog.tsx`) to at most 100 snippets and 900 KB UTF-8 JSON per request with live progress, oversized-item reporting by title, and resumable retry of unsent items on failure or rate limit without changing server body or batch limits. The dialog stays open while an import runs, and it warns before a retry when a proxy or a dropped connection leaves a batch unconfirmed.
- Shift+Tab now leaves the code field of the snippet dialog, which used to trap keyboard focus.

## [3.1.1] — 2026-12-06

### Security
- `websocket-driver` 0.8.3 (was 0.8.2; GHSA-mxfr-rg9v-vp3c and GHSA-pgmr-8h6h-x8vv, high). It is a runtime dependency through `firebase-admin` → `@firebase/database` → `faye-websocket`, so the production audit gate in the release workflow would have blocked the next release. `minimatch` 11.0.10 (GHSA-3924-r96c-gp9w, low, development only). `npm audit` reports 0 vulnerabilities. Lockfile-only change (#45).

### Changed
- `apiRequest`'s result type now defaults to `unknown` instead of `any`, which removes the last lint warning. Every caller already passes an explicit type (#46).
- `server/routes.ts` no longer re-exports `authMiddleware` and `isValidId`, which nothing imported from there; `server/AGENTS.md` now points to their real modules (#44).

### Removed
- Three unreferenced 2025 schema scripts in the repository root (`create_missing_tables.sql`, `fix_column_case.sql`, `fix_db_schema.sh`). The schema is managed by Drizzle and `scripts/add-v2-indexes.sql` (#47).

### Fixed
- README: the Screenshots heading had been merged into the caption line.

## [3.1.0] — 2026-12-02

### Security
- WEB-001 evidence collection: every response now also carries a `Content-Security-Policy-Report-Only` header that is the enforcing policy minus `'unsafe-eval'`, plus a `Reporting-Endpoints` header. Browsers post violations to the new `POST /api/csp-report` endpoint (own rate limit of 30 per minute per IP, 8 kB body limit, logs only directive, blocked URL without query, source file and line, never cookies, tokens or query strings). The enforcing policy is byte-identical to 3.0.1 and still allows `'unsafe-eval'`. Set `CSP_REPORT_ONLY=off` to disable the report-only policy. See the [audit follow-up](docs/security/SECURITY_AUDIT_2026-11-30.md#follow-up-2026-12-02-web-001-evidence-collection).
- CI has a new `secrets` job that scans the full Git history with gitleaks 8.30.1 (pinned by version and SHA-256, no third-party action). It fails on any new finding. Two findings from June 2025 (a database password and a session secret in an old `ecosystem.config.cjs`, removed one commit later) are listed in `.gitleaksignore`; rotate those credentials if they were ever real. The job is not a required status check yet.
- `SECURITY.md` now lists `3.x` as the supported line (it still said `2.x`), with a test that keeps the table in step with `package.json`.

### Added
- No-login demo at `/demo`: the real library workspace (facets, inspector drawer, command palette, collections, settings, comments) on 13 synthetic snippets. It is read-only and runs entirely in the browser: an in-memory stand-in for the API answers the read calls and refuses every write with a clear message, it has its own query cache, and it makes no network request. No auth bypass and no server change. Linked from the public home and the sitemap, covered by Playwright tests including an axe scan in both themes.

### Fixed
- Signed-in header on phones (390px): the brand name pushed the New Snippet button and the account menu 63 px past the right edge, where the clipped layout hid them. The name is now dropped below the `sm` breakpoint in the signed-in header, so search, New Snippet and the account menu stay on screen. The icon-only New Snippet and Favorites buttons now have accessible names. Covered by a Playwright position check and an axe scan at 390px.
- Accessibility (WCAG 2.1 AA) in the signed-in library, found by an axe run over the new demo workspace: the Visibility and Sort selects had no accessible name, and the dimmed count on the active sidebar row had a contrast ratio of 2.83:1 (needs 4.5:1). Counts are now dimmed only on inactive rows. Colours and the teal theme are unchanged.
- The About modal took its version and release date from hard-coded strings. Both now come from `package.json` and the matching CHANGELOG heading at build time, and a test checks that `package.json`, the CHANGELOG and the README badge name the same version. `vite.config.ts` is now loaded only by the development server, so the production bundle never reads it.

## [3.0.1] — 2026-11-30

### Security
- Deferred WEB-001 after a production Google sign-in CSP violation could not be reproduced in three scratch runs with CI dummy Firebase config. Restored `'unsafe-eval'` pending a trace that identifies the blocked endpoint and source. See the [security audit follow-up](docs/security/SECURITY_AUDIT_2026-11-30.md).

### Tests
- Added a Playwright check that clicks Google sign-in and asserts the main page receives no `securitypolicyviolation` events.

## [3.0.0] — 2026-11-30

### Security
- Fixed four audit findings: capped snippet imports, replaced raw database errors with stable client messages, removed unused owner IDs from collection/comment views while preserving caller-owned profile fields, and removed `unsafe-eval` from the Content Security Policy. See [the security audit](docs/security/SECURITY_AUDIT_2026-11-30.md).

### Changed
- Upgraded to React 19, Express 5, Tailwind CSS 4, Vite 8, dotenv 18, `@types/node` 26, and tailwind-merge 3; refreshed compatible minor and patch dependencies.
- Added tagged source releases with a CycloneDX production SBOM, SHA256 checksums, and provenance attestations. Release assets contain source only; CI builds are not published.
- Updated the public library spacing and refreshed the documented screenshots.

### Fixed
- Updated Express SPA fallback routes for Express 5 path syntax and normalized route parameters.
- Added WCAG 2.1 A/AA automated checks in both themes and expanded release asset contract tests.

## [2.1.3] - 2026-11-29

### Security
- Snippet responses no longer expose the owner's Firebase UID. Every snippet endpoint (including `/api/public/snippets`, `/api/public/snippets/:id`, `/api/shared/:shareId` and `/api/collections/:id/snippets`) drops `userId` and returns an `isOwner` flag for the caller instead (`SnippetView` in `shared/types.ts`). The client decides ownership from `isOwner` (#33).
- `GET /api/health` no longer puts the raw database error text in its public 503 body. The server still logs it (#33).

## [2.1.2] - 2026-11-23

### Security
- Comments no longer expose the commenter's Firebase UID: `GET /api/snippets/:id/comments` returns `authorName` (from `users.display_name`, fallback `Anonymous`) instead of `userId`. No schema change.
- The server listens on `127.0.0.1` by default (`HOST` overrides); nginx on the same host is the only client.
- helmet now sends `Referrer-Policy: strict-origin-when-cross-origin`, the value production already used via nginx (needed for Firebase auth). The nginx vhost no longer duplicates helmet's security headers.

### Changed
- Dependencies: Dependabot minor/patch group #26 (22 updates, including Radix UI primitives, TanStack Query 5.108, helmet 8.3, pg 8.23, drizzle-orm 0.45.4, wouter 3.13).
- Dependabot ignores TypeScript 7 and React 19 majors until a planned migration (#21 and #22 closed; both failed CI).
- `LOG_DIR` defaults to `~/logs` via `os.homedir()` instead of a hardcoded home path; removed a duplicate `.gitignore` line.

## [2.1.1] - 2026-11-23

### Changed
- Replaced favicons with the Teal CP rounded-square icon matching the 2.0 brand mark (`public/favicon*`, `public/apple-touch-icon.png`, `theme-color: #0d9488`).
- Raised light-theme `--primary`, `--destructive`, and `--muted-foreground` contrast ratios to pass WCAG AA (white-on-primary `3.41:1` → `5.87:1`); removed `maximum-scale=1` viewport zoom restriction.
- Tightened `PublicHome` hero and mobile layout density so code previews render above the fold, added the `CP` brand badge to mobile header, wired `FilterBadges`, result counts, and clickable card language/tag filters on `PublicHome`, and hid the redundant `Public` pill in public gallery view.
- Aligned `.env.example`, `AGENTS.md`, `client/AGENTS.md`, `server/AGENTS.md`, `shared/AGENTS.md`, and `CONTRIBUTING.md` with the v2.1 architecture and test tooling.

### Fixed
- Gated `CommentSection` submission behind authentication (signed-out users now see a compact Sign In prompt instead of a form that failed with 401) and switched comment styling to semantic design tokens.
- Routed unknown public URLs (`/does-not-exist`) to `NotFound` instead of silently rendering `PublicHome`, modernized `not-found.tsx` with semantic tokens and `<Button asChild>`, and extracted clean messages from JSON API error payloads in `SnippetGrid`.
- Resolved broken `primary-500`/`primary-50` selection classes in `AddToCollectionDialog`, fixed ESLint `react-hooks/exhaustive-deps` warning in `CommandPalette`, synced `SnippetDrawer` line-number/wrap toggles with `PreferencesContext`, URL-encoded `shareId` in the drawer Raw link, and eliminated `$&`/`$1` regex replacer corruption in `injectShareMeta`.

### Removed
- Removed 14 obsolete root/script/asset leftovers (`plan.md`, Replit PRD in `attached_assets/`, unused `generated-icon.png` and `codepatchwork-banner.png`, `import_snippets.sql`, `db_migration.sh`, legacy `scripts/*.js`/`scripts/*.ts`/`scripts/github-migration.sh`, unused `checkbox.tsx` primitive), unused `@assets` Vite alias, and unused `server/db.ts` `query()` export.

## [2.1.0] - 2026-11-22

### Added
- CodePatchwork 2.0 screenshots in `README.md` (`docs/screenshots/`).
- Tier-S CI & supply-chain hardening: SHA-pinned Node 24 GitHub Actions, least-privilege permissions, concurrency control, `.github/dependabot.yml`, `SECURITY.md`, `CHANGELOG.md`, and ESLint 9 flat config (`npm run lint`).
- Real PostgreSQL integration test suite (`npm run test:int`) against live schema + v2 indexes, and Playwright Chromium E2E smoke suite (`npm run test:e2e`, `npm run test:e2e:live`) running in CI.
- App-level IP rate limiting (`server/middleware/rateLimit.ts`) via `express-rate-limit` for API reads, writes, and auth token exchange.

### Changed
- Replaced monolithic `firebase` client package with modular `@firebase/app` + `@firebase/auth`, upgraded `firebase-admin` to v14 modular API, `zod` to v4, `drizzle-zod` to `^0.8.3`, and `express` to `^4.22.3` — eliminating all 17 `npm audit` findings (`0` prod / `0` total).
- Migrated legacy database utility scripts under `scripts/` off `@neondatabase/serverless` and `ws` to `pg`, and removed both unused dependencies.

### Fixed
- Command Palette now reliably closes on `Escape` immediately from the search input.

## [2.0.1] - 2026-11-22

### Fixed
- Aligned `collectionItems` Drizzle schema (`shared/schema.ts`) and `scripts/add-v2-indexes.sql` with the live PostgreSQL table `"collectionItems"` and lowercase column names (`collectionid`, `snippetid`, `createdat`).

## [2.0.0] - 2026-11-22

### Added
- HexaWulf Teal design system with Light / Dark / System theme support.
- Unified Library workspace at `/` with live language & tag facet counts (`GET /api/meta`), visibility filtering, sorting, and Grid / List view toggle.
- Snippet Inspector Drawer with full syntax-highlighted code, line numbers/wrap toggles, Copy Code, Copy Markdown, Download File, Raw link, Duplicate, inline collection membership pills, and inline comments.
- Keyboard-first Command Palette (`⌘K` / `Ctrl+K`) and single-key shortcuts (`/`, `N`, `G`, `L`, `Esc`).
- Upgraded Snippet Editor with Tab indentation, Write / Preview tabs, interactive tag chip input with autocomplete, and Public/Private toggle.
- Persisted `PreferencesContext` (5 Prism syntax themes, monospace font family, tab size, line numbers, word wrap, default layout).
- Drag-and-drop JSON import with validation preview, per-collection JSON export, and remove-from-collection actions.
- Plain-text raw sharing endpoint (`GET /api/shared/:shareId/raw`), `GET /api/snippets/:id/collections`, and server-side OpenGraph `<meta>` injection on `/shared/:shareId`.
- Seven PostgreSQL B-tree and GIN indexes (`scripts/add-v2-indexes.sql`) and Vite vendor chunk splitting (`manualChunks`) with immutable 1-year caching for `/assets/*`.
- Expanded test suite to 62 Vitest tests covering routes, OG meta injection, storage, preferences, and snippet helpers.

### Removed
- Superseded v1 components (`SimpleAdvancedSearch`, `AdvancedSearchBar`, `QuickViewModal`, `SnippetDetail`, `Explore`).

## [1.1.0] - 2026-11-22

### Changed
- Modularized `server/routes.ts` into `server/middleware/auth.ts` and `server/routes/{auth,snippets,collections,comments,helpers}.ts`.
- Standardized About modal developer attribution (`Erling Wulf Weinreich (0xWulf) · dev@0xwulf.dev`).
- Rewrote `README.md` to match current architecture, routes, and deployment workflow.

### Fixed
- Ownership and mass-assignment protections on `PUT /api/snippets/:id` and `PUT /api/collections/:id`.
- Transactional deletes for snippets and collections.
- Multi-tag PostgreSQL query filtering and `/api/health` connection pool leak.
- Severed client-side `drizzle-orm` / `zod` bundle leak (`Collections.js` reduced by 95%).

### Removed
- 41 unused client components/pages and 27 unused direct npm dependencies.

## [1.0.1] - 2025-05-18

### Fixed
- Stability and bug fixes following initial production release.

## [1.0.0] - 2025-05-18

### Added
- Initial release of CodePatchwork with Firebase authentication, PostgreSQL/Drizzle backend, syntax-highlighted snippets, collections, tags, comments, and public sharing.
