// Size limits enforced by the server and mirrored in the client's form fields.
// Lengths are in characters (UTF-16 units, as String.length and zod count them).
export const LIMITS = {
  title: 200,
  language: 50,
  description: 5_000,
  code: 100_000,
  tags: 30,
  tag: 50,
  collectionName: 50,
  collectionDescription: 200,
  comment: 10_000,
  displayName: 80,
  search: 200,
  /** How many language or tag values one list request may filter by. */
  filterValues: 30,
  /** GET /api/public/snippets: rows and total code bytes per response. */
  publicListRows: 500,
  publicListCodeBytes: 5_000_000,
} as const;

/** Per-user storage quotas. */
export const QUOTAS = {
  snippets: 5_000,
  publicSnippets: 500,
  codeBytes: 50_000_000,
} as const;

/** What a user types, and the client sends, to delete the account. */
export const DELETE_ACCOUNT_PHRASE = "delete my account";
