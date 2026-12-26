import type { Request, Response, NextFunction, RequestHandler } from "express";
import { z } from "zod";
import { LIMITS } from "@shared/limits";
import type { Collection, Comment, Snippet, User } from "@shared/schema";
import type { CollectionView, CommentView, SnippetView, UserView } from "@shared/types";
import { storage, type SnippetFilters } from "../storage";
import { isDatabaseBusy, isUnstorableText } from "../dbErrors";
import { errorInfo } from "../logFields";
import logger from "../logger";

const MAX_ID = 2147483647; // Postgres 32-bit serial

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function isValidId(raw: string): boolean {
  if (!/^[0-9]{1,10}$/.test(raw)) return false;
  const id = Number(raw);
  return id >= 1 && id <= MAX_ID;
}

export function parseRouteParam(raw: string | string[]): string {
  if (typeof raw !== "string") {
    throw new HttpError(400, "Invalid route parameter");
  }
  return raw;
}

export function parseId(value: string | string[]): number {
  const raw = parseRouteParam(value);
  if (!isValidId(raw)) {
    throw new HttpError(400, "Invalid ID");
  }
  return Number(raw);
}

/** A query value is used only when it is a non-empty string or a list of strings. */
export function queryStrings(value: unknown): string | string[] | undefined {
  if (typeof value === "string") return value || undefined;
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string")) {
    return value as string[];
  }
  return undefined;
}

function parseBoundedInt(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) return undefined;
  const num = Number(value);
  if (!Number.isSafeInteger(num)) return undefined;
  return Math.min(Math.max(num, min), max);
}

/** Like queryStrings, but refuses lists and values that no real filter needs. */
function filterValues(name: string, value: unknown, maxLength: number): string | string[] | undefined {
  const parsed = queryStrings(value);
  const list = parsed === undefined ? [] : [parsed].flat();
  if (list.length > LIMITS.filterValues || list.some((v) => v.length > maxLength)) {
    throw new HttpError(400, `Too many or too long ${name} filters`);
  }
  return parsed;
}

/** Build validated snippet filters from Express query params. */
export function buildSnippetFilters(
  query: Request["query"],
  base: SnippetFilters = {},
): SnippetFilters {
  const filters: SnippetFilters = { ...base };
  if (typeof query.search === "string" && query.search) {
    if (query.search.length > LIMITS.search) {
      throw new HttpError(400, `Search cannot exceed ${LIMITS.search} characters`);
    }
    filters.search = query.search;
  }
  const language = filterValues("language", query.language, LIMITS.language);
  if (language) filters.language = language;
  const tag = filterValues("tag", query.tag, LIMITS.tag);
  if (tag) filters.tag = tag;
  if (query.favorites === "true") filters.favorites = true;
  if (base.isPublic === undefined) {
    if (query.visibility === "public") filters.isPublic = true;
    if (query.visibility === "private") filters.isPublic = false;
  }
  const limit = parseBoundedInt(query.limit, 1, 500);
  if (limit !== undefined) filters.limit = limit;
  const offset = parseBoundedInt(query.offset, 0, 100000);
  if (offset !== undefined) filters.offset = offset;
  return filters;
}

/** Owner always; anyone else only when the snippet is public. */
export function canViewSnippet(snippet: Snippet, user: User | undefined): boolean {
  return snippet.isPublic === true || (!!user && snippet.userId === user.id);
}

/** Drop the owner's UID from a snippet, mark ownership, and hide favorites from non-owners. */
export function toSnippetView(snippet: Snippet, viewerId?: string): SnippetView {
  const { userId, ...rest } = snippet;
  const isOwner = viewerId !== undefined && userId === viewerId;
  return {
    ...rest,
    isFavorite: isOwner ? rest.isFavorite === true : false,
    isOwner,
  };
}

export function toUserView(user: User): UserView {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...view } = user;
  return view;
}

export function toCollectionView(collection: Collection): CollectionView {
  const { userId: _userId, ...view } = collection;
  return view;
}

// Control characters, zero-width characters and marks that change the writing direction: they can
// make a name look like another one or reorder the text around it.
const NAME_NOISE = new RegExp(
  "[\\p{Cc}\\u061C\\u200B\\u200E\\u200F\\u2028\\u2029\\u202A-\\u202E\\u2060\\u2066-\\u2069\\uFEFF]",
  "gu",
);

/** A display name as other people may see it, or null when nothing readable is left. */
export function cleanDisplayName(name: string | null | undefined): string | null {
  const text = (name ?? "").replace(NAME_NOISE, " ").replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, LIMITS.displayName).join("").trim() || null;
}

export function toCommentView(
  comment: Comment & { displayName?: string | null },
  snippet: Pick<Snippet, "userId">,
  viewerId?: string,
): CommentView {
  const { userId, displayName, ...view } = comment;
  const isSnippetOwner = userId !== null && userId === snippet.userId;
  return {
    ...view,
    authorName: cleanDisplayName(displayName) ?? "Anonymous",
    isSnippetOwner,
    canDelete: viewerId !== undefined && (viewerId === userId || viewerId === snippet.userId),
  };
}

const LANGUAGE_EXT: Record<string, string> = {
  javascript: "js",
  typescript: "ts",
  jsx: "jsx",
  tsx: "tsx",
  python: "py",
  java: "java",
  csharp: "cs",
  cpp: "cpp",
  php: "php",
  go: "go",
  ruby: "rb",
  swift: "swift",
  kotlin: "kt",
  rust: "rs",
  html: "html",
  css: "css",
  scss: "scss",
  sql: "sql",
  json: "json",
  yaml: "yml",
  markdown: "md",
  bash: "sh",
  powershell: "ps1",
  docker: "Dockerfile",
  graphql: "graphql",
};

/** Safe ASCII download filename derived from snippet title and language. */
export function snippetFilename(title: string, language?: string | null): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "snippet";
  const ext = LANGUAGE_EXT[(language ?? "").toLowerCase()] ?? "txt";
  return ext === "Dockerfile" ? "Dockerfile" : `${slug}.${ext}`;
}

export const UNSTORABLE_TEXT_MESSAGE = "The text contains a character that cannot be stored (NUL)";

/** Wrap an async route handler with consistent Zod / HttpError / 500 handling. */
export function asyncHandler(
  label: string,
  fallbackMessage: string,
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (err: unknown) {
      if (err instanceof HttpError) {
        return res.status(err.status).json({ message: err.message });
      }
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.issues[0]?.message ?? "Invalid data", errors: err.issues });
      }
      if (isUnstorableText(err) && !res.headersSent) {
        return res.status(400).json({ message: UNSTORABLE_TEXT_MESSAGE });
      }
      logger.error(`${label} failed`, errorInfo(err));
      if (!res.headersSent) {
        if (isDatabaseBusy(err)) {
          return res.status(503).json({ message: "The server is busy. Please try again." });
        }
        res.status(500).json({ message: fallbackMessage });
      }
    }
  };
}

export async function requireOwnedSnippet(
  id: number,
  userId: string,
  notFoundMessage = "Snippet not found",
): Promise<Snippet> {
  const existing = await storage.getSnippet(id);
  if (!existing) throw new HttpError(404, notFoundMessage);
  if (existing.userId !== userId) throw new HttpError(403, "Forbidden");
  return existing;
}

export async function requireOwnedCollection(id: number, userId: string): Promise<Collection> {
  const existing = await storage.getCollection(id);
  if (!existing) throw new HttpError(404, "Not found");
  if (existing.userId !== userId) throw new HttpError(403, "Forbidden");
  return existing;
}

/** A comment and its snippet, or 404 when the user may not see the snippet. */
export async function requireComment(id: number, user: User): Promise<{ comment: Comment; snippet: Snippet }> {
  const comment = await storage.getComment(id);
  const snippet = comment && (await storage.getSnippet(comment.snippetId));
  // The author may still remove a comment from a snippet that was made private since.
  if (!snippet || !(canViewSnippet(snippet, user) || comment.userId === user.id)) {
    throw new HttpError(404, "Not found");
  }
  return { comment, snippet };
}
