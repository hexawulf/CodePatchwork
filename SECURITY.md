# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `3.x` | Yes |
| `2.x` | No |
| `< 2.0` | No |

## Reporting a Vulnerability

If you discover a security issue in CodePatchwork, please report it privately via GitHub Security Advisories or email **dev@0xwulf.dev** with reproduction steps and impact details instead of opening a public issue. Reports are acknowledged promptly and coordinated before disclosure.

## Security Model & Controls

- **Authentication:** Client sign-in uses Firebase Authentication; every authenticated API request carries a Firebase ID token verified server-side with the Firebase Admin SDK (`server/middleware/auth.ts`). Accounts that were disabled, deleted or signed out everywhere lose access within a minute. A failed lookup is answered with 503, never as signed in.
- **Authorization & Ownership:** Private snippets, collections, and comments enforce owner checks (`userId`) on read, update, and delete endpoints. Update payloads are field-whitelisted to prevent mass assignment (`userId`, `shareId`, `viewCount` cannot be overwritten by callers).
- **Comments:** The author and the owner of the snippet can delete a comment; only the author can edit it. Display names are chosen by their users, so comments by the owner of the snippet carry a badge.
- **Account deletion:** Settings → Account deletes the profile, snippets, collections and comments at once, after a new Google sign-in (`DELETE /api/auth/me`). If you can no longer sign in, write to the address above.
- **Database Integrity:** Parameterized queries via Drizzle ORM and PostgreSQL transactions for cascading deletes (`deleteSnippet`, `deleteCollection`).
- **HTTP Hardening:** Helmet security headers with a Content Security Policy that allows scripts only from this origin and `apis.google.com`, without `'unsafe-inline'` or `'unsafe-eval'` (`server/middleware/csp.ts`), a rate-limited, size-limited `POST /api/csp-report` that logs only violation fields, `X-Powered-By` disabled, 1 MB JSON body limit (read after the rate limiters), tiered IP rate limiting via `express-rate-limit` (`300/15m` API reads, `120/15m` writes, `200/15m` failed sign-ins, `trust proxy` = `1`), HTML-escaped server-side OpenGraph `<meta>` injection for `/shared/:shareId`, and plain-text `X-Content-Type-Options: nosniff` on `/api/shared/:shareId/raw`.
- **Logging:** Sign-ins, failed sign-ins, deletions, imports and changes of visibility are logged with a short hash of the account, never with names, addresses, tokens or snippet text. Error messages are not logged because they can contain user data. The log is limited to 50 MB.
- **Releases:** Release tags must be signed with the maintainer's key, which `scripts/verify-release.sh` checks by fingerprint. The release job uses no dependency cache and attests the archive and a complete production SBOM.
- **Secrets:** Database credentials and Firebase service account JSON paths are supplied solely via environment variables and excluded from version control. CI scans the full Git history with a pinned, checksum-verified gitleaks release on every push and pull request (`.github/workflows/ci.yml`, job `secrets`); `.gitleaks.toml` adds a rule for passwords in connection URLs. `.gitleaksignore` lists the historical findings: a former database password in four files, which was changed and no longer works, and placeholders.
