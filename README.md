# CodePatchwork

[![Live](https://img.shields.io/badge/Live-codepatchwork.com-0d9488?style=flat-square)](https://codepatchwork.com)
[![Version](https://img.shields.io/badge/version-3.4.0-0d9488?style=flat-square)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![CI](https://github.com/hexawulf/CodePatchwork/actions/workflows/ci.yml/badge.svg)](https://github.com/hexawulf/CodePatchwork/actions/workflows/ci.yml)

A fast, keyboard-first visual code snippet library with syntax highlighting, multi-facet filtering, an inline Snippet Inspector Drawer, collections, drag-and-drop JSON import/export, and public sharing links.

**Live instance:** [https://codepatchwork.com](https://codepatchwork.com)

**Try it without signing in:** [https://codepatchwork.com/demo](https://codepatchwork.com/demo) opens the full library on sample data. It is read-only, runs entirely in your browser, and makes no API calls.

![CodePatchwork Your Snippets workspace in light mode](docs/screenshots/library-light.png)

## Release history

- [3.4.0 — 2026-12-26](CHANGELOG.md#340--2026-12-26)
- [3.3.1 — 2026-12-26](CHANGELOG.md#331--2026-12-26)
- [3.3.0 — 2026-12-26](CHANGELOG.md#330--2026-12-26)
- [3.2.0 — 2026-12-26](CHANGELOG.md#320--2026-12-26)
- [3.1.1 — 2026-12-06](CHANGELOG.md#311--2026-12-06)
- [3.1.0 — 2026-12-02](CHANGELOG.md#310--2026-12-02)
- [3.0.1 — 2026-11-30](CHANGELOG.md#301--2026-11-30)
- [3.0.0 — 2026-11-30](CHANGELOG.md#300--2026-11-30)

## Screenshots

Light mode, taken from the read-only [demo](https://codepatchwork.com/demo).

<table>
  <tr>
    <td width="50%">
      <strong>Private Snippets Tab</strong><br/>
      <img src="docs/screenshots/library-private-light.png" alt="Your Snippets filtered to Private snippets only with visibility tabs and lock badges" />
    </td>
    <td width="50%">
      <strong>Snippet Inspector Drawer</strong><br/>
      <img src="docs/screenshots/snippet-drawer.png" alt="Snippet Inspector Drawer with line numbers, copy, Markdown and download actions, collections and comments" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Command Palette (<code>⌘K</code> / <code>Ctrl+K</code>)</strong><br/>
      <img src="docs/screenshots/command-palette.png" alt="Command palette with actions and snippet search" />
    </td>
    <td width="50%">
      <strong>Collections</strong><br/>
      <img src="docs/screenshots/collection-detail.png" alt="A collection of four frontend snippets with export to JSON" />
    </td>
  </tr>
</table>

## Features

- **Your Snippets & Public Gallery** — Signed-in workspace at `/` separates your **Private** and **Public** snippets with URL-backed tabs (`/?visibility=private|public&favorites=1`), grouped sections on All, explicit Private/Public badges, scoped language & tag facets (`GET /api/meta?visibility=...`), and a dedicated **Public gallery** at `/explore` with a **Yours** badge, **Hide mine**, and **Save a copy**.
- **Safe Visibility Changes** — New snippets start private and label submit as **Save as private** / **Save as public**; publishing asks first in a confirmation dialog, while making a snippet private applies immediately with an **Undo** toast.
- **Snippet Inspector Drawer** — Read full syntax-highlighted code with line-number and word-wrap toggles, Copy Code, Copy as Markdown, Download as File, Duplicate, inline Collection toggles, and inline Comments.
- **Keyboard-First Command Palette (`⌘K` / `Ctrl+K`)** — Searches across your entire snippet library (filter before limit), shows Private/Public status, and jumps straight to Private, Public, Public gallery, collections, actions, or syntax themes. Single-key shortcuts: `/` (search), `N` (new snippet), `G` / `L` (grid / list), `Esc` (close).
- **Upgraded Snippet Editor** — Tab-key indentation, live Write / Preview toggle, interactive tag chip input with autocomplete, and inline Public/Private visibility toggle.
- **Persisted Preferences** — Light / Dark / System theme, 5 Prism syntax themes, monospace font selector, tab width (2/4/8), line numbers, word wrap, and default layout.
- **Collections & Batched Import/Export** — Collections with live counts, per-collection JSON export, and drag-and-drop JSON import with automatic batching, progress, and resumable retry.
- **Public Sharing & Raw Endpoint** — Public share pages (`/shared/:shareId`) with server-side OpenGraph `<meta>` injection plus plain-text raw endpoints (`GET /api/shared/:shareId/raw`).
- **Hardened Runtime & CI** — Enforcing CSP without `'unsafe-inline'` or `'unsafe-eval'` scripts, Firebase Admin token verification, ownership checks, rate limiting, lean `--omit=dev` production runtime, and signed-in Playwright E2E coverage.

## Tech Stack

| Layer | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Radix UI, Wouter, TanStack Query 5, `prism-react-renderer` |
| Backend | Node.js 24.12+ (ESM), Express 5, Helmet, Winston, Zod |
| Database | PostgreSQL (B-tree + GIN indexes), Drizzle ORM, `drizzle-zod`, `pg` |
| Auth | Firebase Authentication (client) + Firebase Admin SDK (server token verification) |
| Quality | ESLint 10, Vitest 4, Supertest, Playwright, axe-core |

## Architecture

```text
├── client/          # React 19 + Vite 8 frontend (components, contexts, hooks, lib, pages, demo)
├── public/          # Favicons, llms.txt, and .well-known/security.txt
├── scripts/         # DB index SQL, release verification/assets, smoke, bundle & leak guards
├── server/          # Express 5 API (index, routes/, middleware/, storage, static, viteDev)
├── shared/          # Drizzle PostgreSQL schema, releaseInfo, and shared DTO types
└── e2e/             # Playwright smoke, demo, and signed-in E2E suites
```

## Quick Start

Requires **Node.js 24.12+**, **PostgreSQL**, and a Firebase project with Google Sign-In.

```bash
git clone https://github.com/hexawulf/CodePatchwork.git
cd CodePatchwork
npm ci --ignore-scripts
cp .env.example .env   # fill in DATABASE_URL, GOOGLE_APPLICATION_CREDENTIALS, VITE_FIREBASE_*
npm run db:push
psql "$DATABASE_URL" -f scripts/add-v2-indexes.sql
npm run dev
```

## Production Deployment

Build first, then switch to a lean production install:

```bash
npm ci --ignore-scripts
npm run check
npm test
npm run build
npm ci --omit=dev --ignore-scripts
psql "$DATABASE_URL" -f scripts/add-v2-indexes.sql
pm2 reload codepatchwork --update-env
```

For the full **API endpoint reference**, **npm scripts table**, and **rollback switches**, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Security & Contributing

- Security policy and disclosure: [SECURITY.md](SECURITY.md) (`/.well-known/security.txt`)
- Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md)

## License

[MIT](LICENSE) — Copyright (c) 2025-2026 Erling Wulf Weinreich (0xWulf)
