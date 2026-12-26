import type { CollectionView, CommentView, SnippetView } from "@shared/types";

/**
 * Synthetic data for the signed-out /demo workspace. Nothing here comes from a real library:
 * no real names, addresses or links. Dates are relative to page load so the demo looks current.
 */

/** Wire format: what the real API sends after JSON encoding (dates are ISO strings). */
type Wire<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] };

export type DemoSnippet = Wire<SnippetView>;
export type DemoCollection = Wire<CollectionView>;
export type DemoComment = Wire<CommentView>;

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

function snippet(
  id: number,
  title: string,
  description: string,
  language: string,
  tags: string[],
  code: string,
  extra: { favorite?: boolean; isPublic?: boolean; views?: number; updatedHoursAgo: number },
): DemoSnippet {
  return {
    id,
    title,
    description,
    code,
    language,
    tags,
    createdAt: ago(extra.updatedHoursAgo + 24 * 9),
    updatedAt: ago(extra.updatedHoursAgo),
    viewCount: extra.views ?? 0,
    isFavorite: extra.favorite ?? false,
    shareId: null,
    isPublic: extra.isPublic ?? false,
    isOwner: false,
  };
}

export const DEMO_SNIPPETS: DemoSnippet[] = [
  snippet(
    1,
    "Debounce hook",
    "React hook that delays a fast-changing value, for example a search box.",
    "typescript",
    ["react", "hooks"],
    `import { useEffect, useState } from "react";

export function useDebounce<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
`,
    { favorite: true, isPublic: true, views: 48, updatedHoursAgo: 2 },
  ),
  snippet(
    2,
    "Retry with exponential backoff",
    "Retries an async call with growing delays and a little jitter.",
    "typescript",
    ["async", "utils"],
    `export async function retry<T>(
  fn: () => Promise<T>,
  { attempts = 4, baseMs = 200 }: { attempts?: number; baseMs?: number } = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const delay = baseMs * 2 ** attempt + Math.random() * baseMs;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
`,
    { isPublic: true, views: 31, updatedHoursAgo: 7 },
  ),
  snippet(
    3,
    "Find the 20 largest files",
    "Disk usage triage: biggest files under the current directory.",
    "bash",
    ["shell", "disk"],
    `# human-readable sizes, largest first
find . -type f -exec du -h {} + | sort -rh | head -20
`,
    { favorite: true, isPublic: true, views: 64, updatedHoursAgo: 26 },
  ),
  snippet(
    4,
    "Rolling 7-day average",
    "Window function that smooths a daily metric.",
    "sql",
    ["sql", "analytics"],
    `SELECT
  day,
  amount,
  avg(amount) OVER (
    ORDER BY day
    ROWS BETWEEN 6 PRECEDING AND CURRENT ROW
  ) AS avg_7d
FROM daily_sales
ORDER BY day;
`,
    { isPublic: true, views: 22, updatedHoursAgo: 30 },
  ),
  snippet(
    5,
    "Read a CSV into dictionaries",
    "Standard library only. Each row becomes a dict keyed by the header.",
    "python",
    ["python", "files"],
    `import csv
from pathlib import Path


def read_rows(path: str) -> list[dict[str, str]]:
    with Path(path).open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


if __name__ == "__main__":
    for row in read_rows("data.csv"):
        print(row)
`,
    { views: 9, updatedHoursAgo: 52 },
  ),
  snippet(
    6,
    "Context timeout for HTTP calls",
    "Cancel a slow request instead of waiting on the default client.",
    "go",
    ["go", "http"],
    `package main

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

func fetch(url string) (int, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return 0, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	return res.StatusCode, nil
}

func main() {
	status, err := fetch("https://example.com/api/health")
	fmt.Println(status, err)
}
`,
    { isPublic: true, views: 17, updatedHoursAgo: 75 },
  ),
  snippet(
    7,
    "Compose healthcheck",
    "Wait for a database before the app container starts.",
    "yaml",
    ["docker", "ops"],
    `services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_PASSWORD: change-me
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      timeout: 3s
      retries: 10

  app:
    build: .
    depends_on:
      db:
        condition: service_healthy
`,
    { views: 12, updatedHoursAgo: 100 },
  ),
  snippet(
    8,
    "Multi-stage Node image",
    "Small production image: build in one stage, run in another.",
    "docker",
    ["docker", "node"],
    `FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY package*.json ./
RUN npm ci --omit=dev
USER node
CMD ["node", "dist/index.js"]
`,
    { isPublic: true, views: 40, updatedHoursAgo: 130 },
  ),
  snippet(
    9,
    "Accessible focus ring",
    "Visible keyboard focus that still looks clean for mouse users.",
    "css",
    ["css", "a11y"],
    `:focus-visible {
  outline: 2px solid #0d9488;
  outline-offset: 2px;
  border-radius: 4px;
}

:focus:not(:focus-visible) {
  outline: none;
}
`,
    { isPublic: true, views: 26, updatedHoursAgo: 170 },
  ),
  snippet(
    10,
    "Result type for error handling",
    "Return errors as values instead of panicking.",
    "rust",
    ["rust", "errors"],
    `use std::num::ParseIntError;

fn parse_port(input: &str) -> Result<u16, ParseIntError> {
    input.trim().parse::<u16>()
}

fn main() {
    match parse_port("8080") {
        Ok(port) => println!("port {port}"),
        Err(err) => eprintln!("bad port: {err}"),
    }
}
`,
    { views: 6, updatedHoursAgo: 220 },
  ),
  snippet(
    11,
    "Undo the last commit, keep the changes",
    "Soft reset: the commit goes away, the work stays staged.",
    "bash",
    ["git"],
    `git reset --soft HEAD~1
git status --short
`,
    { favorite: true, isPublic: true, views: 83, updatedHoursAgo: 300 },
  ),
  snippet(
    12,
    "Keyset pagination",
    "Stable paging that does not slow down on deep pages.",
    "sql",
    ["sql", "performance"],
    `-- first page
SELECT id, title, created_at
FROM posts
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- next page: pass the last row of the previous page
SELECT id, title, created_at
FROM posts
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 20;
`,
    { views: 14, updatedHoursAgo: 340 },
  ),
  snippet(
    13,
    "Fetch JSON with a timeout",
    "AbortController keeps a stuck request from hanging the UI.",
    "javascript",
    ["javascript", "http"],
    `export async function getJson(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
`,
    { isPublic: true, views: 35, updatedHoursAgo: 400 },
  ),
];

/** Synthetic public snippets by other authors that appear only in /demo/explore. */
export const DEMO_COMMUNITY_SNIPPETS: DemoSnippet[] = [
  snippet(
    101,
    "Rate-limit token bucket",
    "Compact in-memory token bucket for throttling background jobs.",
    "typescript",
    ["rate-limit", "algorithms"],
    `export class TokenBucket {
  private tokens: number;
  private last = Date.now();
  constructor(private readonly cap: number, private readonly perSec: number) {
    this.tokens = cap;
  }
  take(cost = 1): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.cap, this.tokens + ((now - this.last) / 1000) * this.perSec);
    this.last = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}
`,
    { isPublic: true, views: 92, updatedHoursAgo: 4 },
  ),
  snippet(
    102,
    "Safe SQLite online backup",
    "Create a consistent snapshot without stopping writers.",
    "bash",
    ["sqlite", "ops"],
    `set -euo pipefail
sqlite3 app.db ".backup 'app-backup.db'"
sqlite3 app-backup.db "PRAGMA integrity_check;"
`,
    { isPublic: true, views: 57, updatedHoursAgo: 18 },
  ),
  snippet(
    103,
    "Exhaustive switch helper",
    "Fail type-checking when a discriminated union gains a new member.",
    "typescript",
    ["typescript", "types"],
    `export function assertNever(value: never): never {
  throw new Error(\`Unhandled case: \${JSON.stringify(value)}\`);
}
`,
    { isPublic: true, views: 41, updatedHoursAgo: 46 },
  ),
];

export const DEMO_COLLECTIONS: DemoCollection[] = [
  {
    id: 1,
    name: "Frontend patterns",
    description: "Hooks, fetch helpers and CSS I reach for often.",
    createdAt: ago(24 * 20),
    updatedAt: ago(24 * 2),
  },
  {
    id: 2,
    name: "Shell and ops",
    description: "One-liners and container recipes.",
    createdAt: ago(24 * 18),
    updatedAt: ago(24 * 5),
  },
  {
    id: 3,
    name: "Databases",
    description: "Queries worth keeping.",
    createdAt: ago(24 * 15),
    updatedAt: ago(24 * 12),
  },
];

export const DEMO_ITEMS: { collectionId: number; snippetId: number }[] = [
  { collectionId: 1, snippetId: 1 },
  { collectionId: 1, snippetId: 2 },
  { collectionId: 1, snippetId: 9 },
  { collectionId: 1, snippetId: 13 },
  { collectionId: 2, snippetId: 3 },
  { collectionId: 2, snippetId: 7 },
  { collectionId: 2, snippetId: 8 },
  { collectionId: 2, snippetId: 11 },
  { collectionId: 3, snippetId: 4 },
  { collectionId: 3, snippetId: 12 },
];

export const DEMO_COMMENTS: DemoComment[] = [
  {
    id: 1,
    snippetId: 1,
    content: "Works well with a 250 ms delay for a search box.",
    createdAt: ago(20),
    updatedAt: ago(20),
    authorName: "Sample Reviewer",
    isSnippetOwner: false,
    canDelete: false,
  },
  {
    id: 2,
    snippetId: 1,
    content: "Add a leading-edge option if you need instant feedback on the first keystroke.",
    createdAt: ago(5),
    updatedAt: ago(5),
    authorName: "Sample Author",
    isSnippetOwner: true,
    canDelete: false,
  },
  {
    id: 3,
    snippetId: 6,
    content: "Remember to close the response body, or connections leak.",
    createdAt: ago(60),
    updatedAt: ago(60),
    authorName: "Sample Reviewer",
    isSnippetOwner: false,
    canDelete: false,
  },
];
