# Security Audit — CodePatchwork — 2026-11-30

## 1. Executive summary

Overall risk: **Low, with WEB-001 deferred**. A full source review covered the Express API, React rendering, PostgreSQL/Drizzle storage, authentication and ownership checks, dependencies, and GitHub Actions. Four findings were confirmed: one medium and three low. Three are fixed with regression coverage; WEB-001 remains deferred pending a reproducible production sign-in CSP trace. No committed credential candidate was identified by manual history review; dedicated secrets scanners were unavailable.

| Severity | Found | Confirmed | Fixed | Deferred | Rejected |
|---|---:|---:|---:|---:|---:|
| Critical | 0 | 0 | 0 | 0 | 0 |
| High | 0 | 0 | 0 | 0 | 0 |
| Medium | 1 | 1 | 1 | 0 | 0 |
| Low | 3 | 3 | 2 | 1 | 0 |
| Info | 0 | 0 | 0 | 0 | 0 |

Top risks addressed: unbounded import batches increased database work; one import error path returned raw database diagnostics; response DTOs included owner UID fields the client did not use. The CSP finding is deferred while the production Google sign-in violation is investigated.

**Manual action required before release:** complete the signed-in click-through listed in §5. The E2E suite intentionally does not authenticate with a real Firebase account.

## 2. Scope & method

- Repository visibility: public. Base: `main` at `52cd67c70e30b8c44d7462661a92bf483ac49f88`.
- Work branch: `security/audit-2026-11-29`.
- Covered layers: secrets/history, dependencies, authentication, authorization, injection/input handling, web/client, API, logging/privacy, crypto, business logic, CI/CD, containers, infrastructure, and LLM integrations.
- Containers and infrastructure artefacts were absent from the repository; no LLM integration was found. These layers were recorded as not applicable.
- Method: three read-only layer reviewers, followed by independent verification and a separate check of the response-projection findings. Findings were traced against source, tests, and middleware before fixing.
- Tools: Node 24.22.3, npm 11.14.1, TypeScript, ESLint, Vitest, Playwright Chromium, and `npm audit --omit=dev`. `gitleaks`, `trufflehog`, `semgrep`, `osv-scanner`, `trivy`, `actionlint`, and `zizmor` were unavailable. No scanner was installed.
- History review used a redacted-pattern scan over reachable Git history. No credential candidate was found. This does not substitute for a dedicated secrets scanner.
- Limitations: external Firebase project settings and deployed proxy/runtime behavior were not inspected. Real sign-in and signed-in UI flows were not automated.

Baseline on the audited main commit: lint passed with one existing `no-explicit-any` warning; typecheck passed; unit tests 75 passed / 1 skipped; PostgreSQL integration 1 passed; E2E 4 passed; build passed; `npm audit --omit=dev` found 0 vulnerabilities.

## 3. Architecture & trust boundaries

The browser sends public and authenticated requests to an Express API. Firebase ID tokens are verified by Firebase Admin; authenticated routes load the corresponding local user and scope private operations to that identity. Route handlers validate inputs and use Drizzle for PostgreSQL access. Public snippet/share responses are shaped separately from stored rows; the client renders snippet text through React and Prism.

```mermaid
flowchart LR
  Browser[Browser / React] -->|public or bearer-token request| API[Express API]
  API -->|verify ID token| Firebase[Firebase Authentication]
  API -->|Drizzle queries| DB[(PostgreSQL)]
  DB -->|stored snippets and profile rows| API
  API -->|public DTOs or caller-scoped DTOs| Browser
  GitHub[GitHub Actions] -->|lint, tests, build| Repo[Repository]
```

## 4. Findings

### [MEDIUM] API-002 — Snippet import lacked a batch limit

- Location: `server/routes/snippets.ts`; CWE-400; confidence: confirmed.
- Evidence: the route accepted any array and performed one storage insert for each valid entry. The JSON parser limited bytes, but not item count.
- Scenario: an authenticated caller could submit many tiny valid entries within one body and force repeated database writes in one request.
- Fix: reject imports above 100 entries before starting writes. Regression test verifies rejection and that no entries were inserted.
- Status: **Fixed** in `da1514efb2918de172e3866bf3d534ff1c52cc66`.

### [LOW] API-001 — Snippet import returned raw database error text

- Location: `server/routes/snippets.ts`; CWE-209; confidence: confirmed.
- Evidence: the per-item catch copied `err.message` into `failed[].reason`.
- Scenario: a failing write could return database/driver diagnostics to the authenticated caller.
- Fix: log the exception server-side and return a fixed `Failed to save snippet` reason. Regression test verifies the response does not contain the simulated database error.
- Status: **Fixed** in `24b1e27a4f31b2ed307c453670254c07f88c5d40`.

### [LOW] API-003 — Collection and comment responses included unused owner UIDs

- Location: `server/routes/collections.ts`, `server/routes/comments.ts`, `server/routes/helpers.ts`; CWE-200; confidence: confirmed.
- Evidence: raw collection/comment rows included `userId`, which the client did not read. Public comment reads already use a view with `authorName` instead of `userId`.
- Scenario: API consumers received a stable internal owner identifier even though the UI only needs collection/comment fields and server-computed access decisions.
- Fix: add response projections that omit `userId` on collection and comment DTOs. Keep collection/comment resource IDs and timestamps; client actions and display use them. Regression tests verify the projection and that the database still stores the authenticated author.
- Signed-in profile compatibility: `/api/auth/user` and `/api/auth/me` continue to return the caller's own `id`, `email`, `displayName`, and `photoURL`. Header and Settings read the caller's email; this does not expose another user's record. Only unused user timestamps were removed from those profile responses.
- Status: **Fixed** in `9c10413a3ea4d170ffd088428e7859ccd1de4d2d`.

### [LOW] WEB-001 — CSP allowed eval-based script execution

- Location: `server/index.ts`; CWE-693; confidence: confirmed.
- Evidence: `script-src` included `'unsafe-eval'` with no demonstrated production requirement.
- Scenario: the directive weakened browser protection if a separate script injection or same-origin script compromise occurred; no current XSS sink was established.
- Follow-up evidence: after v3.0.0 was briefly deployed, the production Google sign-in probe recorded one `connect-src` violation and console errors. The raw `SecurityPolicyViolationEvent` fields (`blockedURI`, `sourceFile`, and `lineNumber`) and unredacted console messages were not saved, so the endpoint and source location cannot be stated. The operator reports that the same check on v2.1.3 had zero violations and zero console errors. A scratch clone at `4fc7c41` was built with CI dummy Firebase config and tested on loopback: three consecutive sign-in clicks produced zero CSP events; each received Firebase's expected invalid-key 400 response, so this did not identify the production source. The v2.1.3-to-v3.0.0 CSP diff only removed `'unsafe-eval'`; `connect-src` did not change. The cause is therefore unresolved.
- Interim action: restore `'unsafe-eval'` in 3.0.1 under the operator's fallback instruction. A new E2E test records main-page `securitypolicyviolation` events during a Google sign-in click. Do not treat this as a permanent resolution; repeat the three-run production check before declaring the deployment good.
- Status: **Deferred** in 3.0.1 pending an unredacted production trace and root-cause confirmation.

## 5. Route / endpoint access matrix

| Method | Path | Access | Authorization / response notes |
|---|---|---|---|
| GET | `/api/test`, `/api/health` | Public | Health failure returns a generic body; details are logged server-side. |
| POST | `/api/auth/user` | Public + verified Firebase token | Identity is derived from the verified token; response is the caller's own profile. |
| GET | `/api/auth/me` | Authenticated | Returns the caller's own profile. |
| GET | `/api/snippets`, `/api/snippets/export` | Authenticated | Queries scoped to the caller. |
| POST | `/api/snippets`, `/api/snippets/import` | Authenticated | Caller assigned as owner; import batch capped at 100. |
| GET | `/api/snippets/:id` | Public/optional-auth | Owner or public visibility; otherwise 404. |
| GET | `/api/snippets/:id/collections` | Authenticated | Snippet visibility checked; membership scoped to caller. |
| PUT/DELETE | `/api/snippets/:id` | Authenticated + owner | Owner required. |
| POST | `/api/snippets/:id/favorite`, `/share`, `/publish` | Authenticated + owner | Owner required. |
| GET | `/api/shared/:shareId`, `/api/shared/:shareId/raw` | Public | Requires matching public snippet; raw response is `text/plain` with `nosniff`. |
| GET | `/api/public/snippets`, `/api/public/snippets/:id` | Public | Queries require public visibility; snippet DTO omits owner UID and sets server-computed `isOwner`. |
| GET | `/api/meta`, `/api/languages`, `/api/tags` | Public/optional-auth | Optional token only scopes personalized data. |
| GET | `/api/collections`, `/api/collections/:id` | Authenticated + owner scope | Collections are scoped to caller; response omits `userId`. |
| GET | `/api/collections/:id/snippets` | Authenticated + collection owner | Requires collection ownership and filters private snippets by visibility. |
| POST | `/api/collections` | Authenticated | Owner ID assigned from verified caller; response omits `userId`. |
| PUT/DELETE | `/api/collections/:id` | Authenticated + owner | Owner required; update cannot change owner ID. |
| POST/DELETE | `/api/collections/:collectionId/snippets/:snippetId` | Authenticated + owner/visibility | Collection owner required; adding also checks snippet visibility. |
| GET | `/api/snippets/:snippetId/comments` | Public/optional-auth | Snippet visibility required; comment view uses `authorName`, not UID/email. |
| POST | `/api/snippets/:snippetId/comments` | Authenticated + visibility | Author ID set from verified caller; response omits `userId`. |
| PUT/DELETE | `/api/comments/:id` | Authenticated + comment owner | Comment owner required; update changes content only and response omits `userId`. |

### Signed-in click-through checklist

E2E covers signed-out public pages only. The operator should verify these flows with a real account before release:

- Sign in and confirm the account name/email display in Header and Settings; auth responses retain the signed-in user's own `id` and `email`.
- Create, list, open, rename, and delete a collection; confirm the collection ID and creation date still drive the UI while response JSON omits `userId`.
- Add/remove a snippet in a collection and confirm only visible snippets appear.
- Create, edit, and delete a comment; confirm the UI displays `authorName` and `createdAt` and mutation responses omit `userId`.
- As a second account, confirm another user's private snippets/collections/comments remain inaccessible and ownership controls are driven by `snippet.isOwner`, not a client-side UID comparison.
- Inspect public snippet and comment responses for owner UID/email fields.

### Client field review (fields changed by API-003)

| Object / field | Client reads checked | Decision |
|---|---|---|
| User `id` | `client/src/lib/useAuth.ts` uses the response shape; no component compares `user.id` for ownership. | Retained for the caller's own auth profile and compatibility. |
| User `email` | `client/src/components/Header.tsx` and `client/src/pages/Settings.tsx`. | Retained for the caller's own profile. |
| User `createdAt` / `updatedAt` | Searched client source; no profile consumer. | Omitted from auth profile DTO. |
| Collection `id` | `Collections.tsx`, `AddToCollectionDialog.tsx`, collection actions/navigation. | Retained. |
| Collection `userId` | Searched client source; no component reads or compares it. | Omitted from collection DTOs. |
| Collection `createdAt` / `updatedAt` | `createdAt` is rendered in `Collections.tsx`; no direct `updatedAt` consumer. | Both retained to avoid needless API narrowing. |
| Comment `id` | `CommentSection.tsx` uses it as the render key. | Retained. |
| Comment `userId` | Searched client source; no component reads it. | Omitted from comment DTOs. |
| Comment `createdAt` / `updatedAt` | `createdAt` is displayed in `CommentSection.tsx`; no direct `updatedAt` consumer. | Both retained. |

Snippet ownership controls in `SnippetCard.tsx` and `SnippetDrawer.tsx` use the server-computed `snippet.isOwner` flag. No client `user.id`/`snippet.userId` comparison was found.

## 6. Dependency summary

`npm audit --omit=dev` found zero production dependency vulnerabilities. No dependency changes were made in A1. The lockfile uses npm registry sources; no git/tarball dependency source was found.

## 7. Positive observations

- Firebase bearer tokens are verified server-side; caller identity comes from the decoded token.
- Mutating snippet/collection/comment paths enforce ownership or visibility checks.
- Snippet views omit `userId` and expose a server-computed `isOwner` flag.
- Public comment views use display names rather than user IDs.
- API JSON bodies are limited to 1 MiB; API/auth/write rate limiters are applied.
- Drizzle query construction uses parameterized expressions; no raw user-built SQL was identified.
- Helmet supplies CSP and security headers; Actions use full-SHA pins, read-only `contents` permission, and no `pull_request_target`.

## 8. Recommendations beyond this PR

- Add a dedicated secrets scanner in CI after evaluating contributor impact.
- Keep the signed-in click-through checklist as a release step; current E2E deliberately avoids real Firebase authentication.
- Re-evaluate CSP directives when Firebase SDK requirements change; keep `unsafe-eval` absent unless an evidenced production requirement appears.

## 9. Out-of-scope observations

External Firebase project configuration and deployed reverse-proxy behavior were not examined. No production data or runtime configuration was accessed.

## Appendix A — Rejected findings

None.

## Appendix B — Raw tool output summary

- `npm audit --omit=dev`: 0 vulnerabilities.
- Baseline tests: unit 75 passed / 1 skipped; integration 1 passed; E2E 4 passed.
- After A1 fixes: unit 78 passed / 1 skipped; integration 1 passed; E2E 4 passed; lint and typecheck passed; build passed.
- Lint warning unchanged: `client/src/lib/queryClient.ts` has an existing `no-explicit-any` warning.
- Dedicated scanners unavailable: `gitleaks`, `trufflehog`, `semgrep`, `osv-scanner`, `trivy`, `actionlint`, `zizmor`.

## Follow-up 2026-12-02: WEB-001 evidence collection

Status of WEB-001 stays **Deferred**. `'unsafe-eval'` is still in the enforcing policy; nothing about enforcement changed.

What was added (branch `sec/csp-report-only`):

- A `Content-Security-Policy-Report-Only` header: the enforcing policy without `'unsafe-eval'` and without `upgrade-insecure-requests` (report-only policies ignore it). Every other directive is identical, so a report can only come from the missing eval permission. Tests assert this.
- `Reporting-Endpoints: csp-endpoint="/api/csp-report"`, `report-uri` and `report-to` on the report-only policy.
- `POST /api/csp-report`: 30 requests per minute per IP, 8 kB body limit, accepts `application/csp-report`, `application/reports+json` and `application/json`. It logs the effective directive, the violated directive name, the blocked URL, document URL and source file reduced to origin and path (no query, fragment or credentials; `/shared/<id>` is masked), line and column numbers, and the disposition. It does not log cookies, headers, tokens, user agents or script samples.
- Rollback: set `CSP_REPORT_ONLY=off` and restart, or revert the change.

Code and build findings (bundle `dist/public/assets/*.js` at 3.0.1): no `eval(`, `new Function(` or string `setTimeout` in application or vendor chunks. The Firebase popup flow loads Google's gapi script from `apis.google.com`; that script and the scripts it loads are the main suspects for an eval requirement. The v2.1.3 to v3.0.0 diff changed only `script-src`, so the single production `connect-src` violation was probably a follow-on effect of a blocked eval. This is still a hypothesis.

Decision rule for enforcing: collect at least 7 days of production reports, including at least three real Google sign-ins on two browsers. If no report has an effective directive of `script-src` or `script-src-elem` with blocked URL `eval`, remove `'unsafe-eval'` from the enforcing policy and keep the report-only policy for another week. If a report names a source file, that script is the dependency; keep `'unsafe-eval'` and document it.

## Follow-up 2026-12-02: verification of the report path

A local Chromium (159) with the exact production headers delivered a `report-to` eval report to `/api/csp-report` within about a minute; the log line contained only the whitelisted fields.


## Follow-up 2026-12-26: enforcing CSP without `'unsafe-eval'`

Status of WEB-001: **fixed in code, pending production sign-in checks** (not closed yet).

Evidence collected since 2026-12-02:

- The report-only policy without `'unsafe-eval'` ran in production for more than 7 days (since 2026-12-02).
- The production log recorded **one** CSP report: the deliberate verification test on 2026-12-02 19:20.
- `POST /api/auth/user` succeeded on 2026-12-04, 2026-12-06, and 2026-12-08; however, a page load with a stored session also calls that endpoint, so those entries do not prove three distinct Google popup sign-ins across two browsers.
- `client/index.html` and the live HTML shell contain no inline scripts.

What changed for 3.2.0 (`sec/wp3-csp-no-eval`):

- `buildDirectives` (`server/middleware/csp.ts`) now drops `'unsafe-eval'` from the enforcing `Content-Security-Policy` header by default.
- Rollback without a rebuild: set `CSP_ALLOW_EVAL=on` and restart the server to restore the exact 3.0.1 enforcing policy.
- The `Content-Security-Policy-Report-Only` probe now also drops `'unsafe-inline'` and `https://*.firebaseio.com` from `script-src` (keeping every other directive identical) to gather evidence for a future release.
- Local browser verification: the signed-in Playwright suite confirms `eval("1")` throws `EvalError` in the page and records zero `securitypolicyviolation` events across all signed-in flows.
- Closing condition: after deploying 3.2.0, complete real Google popup sign-ins in both Chromium and Firefox, create and delete a private snippet, and verify zero `csp-violation` logs. Only then may WEB-001 be marked closed.
