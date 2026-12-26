import type { Express, Request } from "express";
import { z } from "zod";
import { LIMITS } from "@shared/limits";
import { audit } from "../audit";
import { isUnstorableText } from "../dbErrors";
import { errorInfo } from "../logFields";
import { storage } from "../storage";
import logger from "../logger";
import { authMiddleware, optionalAuthMiddleware } from "../middleware/auth";
import {
  HttpError,
  UNSTORABLE_TEXT_MESSAGE,
  asyncHandler,
  buildSnippetFilters,
  canViewSnippet,
  parseId,
  parseRouteParam,
  requireOwnedSnippet,
  snippetFilename,
  toSnippetView,
} from "./helpers";
import { PUBLIC_LIST_BOUNDS, codeBytes, quotaProblem, requireQuota } from "./quota";
import { createSnippetSchema, updateSnippetSchema } from "./validation";

const MAX_IMPORT_ITEMS = 100;

const setVisibilitySchema = z.object({ isPublic: z.boolean({ error: "isPublic must be true or false" }) });

/** Title echoed back for an item that was not imported. */
function failedTitle(title: unknown): string {
  return typeof title === "string" && title.trim() ? title.trim().slice(0, LIMITS.title) : "untitled";
}

function bumpViewCount(id: number): void {
  storage.incrementSnippetViewCount(id).catch((err: unknown) => {
    logger.warn("View count not updated", { snippet: id, ...errorInfo(err) });
  });
}

/** Log a change of visibility, whichever request made it. */
function auditVisibility(req: Request, snippet: number, before: boolean | null, after: boolean | null): void {
  if (Boolean(before) === Boolean(after)) return;
  audit(req, after ? "snippet.publish" : "snippet.unpublish", { snippet });
}

export function registerSnippetRoutes(app: Express): void {
  // ─── Authenticated Snippets ───────────────────────────────────

  app.get(
    "/api/snippets",
    authMiddleware,
    asyncHandler("GET /api/snippets", "Failed to get snippets", async (req, res) => {
      const filters = buildSnippetFilters(req.query, { userId: req.user!.id });
      const list = await storage.getSnippets(filters);
      res.json(list.map((s) => toSnippetView(s, req.user!.id)));
    }),
  );

  // Registered before /api/snippets/:id so "export" is not read as an id.
  app.get(
    "/api/snippets/export",
    authMiddleware,
    asyncHandler("GET /api/snippets/export", "Failed to export snippets", async (req, res) => {
      const list = await storage.getSnippets({ userId: req.user!.id });
      res.json(
        list.map((s) => ({
          title: s.title,
          description: s.description,
          code: s.code,
          language: s.language,
          tags: s.tags ?? [],
          isFavorite: s.isFavorite === true,
          isPublic: s.isPublic === true,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        })),
      );
    }),
  );

  app.post(
    "/api/snippets/import",
    authMiddleware,
    asyncHandler("POST /api/snippets/import", "Failed to import snippets", async (req, res) => {
      const userId = req.user!.id;
      const { snippets } = req.body ?? {};

      if (!Array.isArray(snippets)) {
        throw new HttpError(400, "Invalid input: snippets must be an array");
      }
      if (snippets.length > MAX_IMPORT_ITEMS) {
        throw new HttpError(413, `Import cannot contain more than ${MAX_IMPORT_ITEMS} snippets`);
      }

      const success: { id: number; title: string }[] = [];
      const failed: { index: number; title: string; reason: string }[] = [];
      const usage = await storage.getSnippetUsage(userId);
      const publicBefore = usage.publicSnippets;

      for (let i = 0; i < snippets.length; i++) {
        const s = snippets[i];
        if (!s || typeof s.title !== "string" || !s.title.trim() || typeof s.code !== "string" || !s.code) {
          failed.push({
            index: i,
            title: failedTitle(s?.title),
            reason: "Missing required fields",
          });
          continue;
        }
        // Wrong types in optional fields fall back to a default; values over a limit are refused.
        const parsed = createSnippetSchema.safeParse({
          title: s.title,
          code: s.code,
          language: typeof s.language === "string" && s.language.trim() ? s.language : "text",
          description: typeof s.description === "string" ? s.description : null,
          tags: Array.isArray(s.tags) ? s.tags.filter((t: unknown) => typeof t === "string") : null,
          isFavorite: s.isFavorite === true,
          isPublic: s.isPublic === true,
        });
        if (!parsed.success) {
          failed.push({ index: i, title: failedTitle(s.title), reason: parsed.error.issues[0].message });
          continue;
        }
        const change = {
          snippets: 1,
          publicSnippets: parsed.data.isPublic ? 1 : 0,
          codeBytes: codeBytes(parsed.data.code),
        };
        const problem = quotaProblem(usage, change);
        if (problem) {
          failed.push({ index: i, title: failedTitle(s.title), reason: problem });
          continue;
        }
        try {
          const created = await storage.createSnippet({ ...parsed.data, userId });
          usage.snippets += change.snippets;
          usage.publicSnippets += change.publicSnippets;
          usage.codeBytes += change.codeBytes;
          success.push({ id: created.id, title: created.title });
        } catch (err: unknown) {
          const unstorable = isUnstorableText(err);
          if (!unstorable) logger.error("POST /api/snippets/import item failed", errorInfo(err));
          failed.push({
            index: i,
            title: failedTitle(s.title),
            reason: unstorable ? UNSTORABLE_TEXT_MESSAGE : "Failed to save snippet",
          });
        }
      }

      audit(req, "snippet.import", {
        imported: success.length,
        failed: failed.length,
        published: usage.publicSnippets - publicBefore,
      });
      const msg =
        `Successfully imported ${success.length} snippets.` +
        (failed.length > 0 ? ` Failed to import ${failed.length} snippets.` : "");
      res.status(201).json({ message: msg, success, failed });
    }),
  );

  app.get(
    "/api/snippets/:id",
    optionalAuthMiddleware,
    asyncHandler("GET /api/snippets/:id", "Failed to get snippet", async (req, res) => {
      const id = parseId(req.params.id);
      const snippet = await storage.getSnippet(id);
      if (!snippet || !canViewSnippet(snippet, req.user)) {
        throw new HttpError(404, "Snippet not found");
      }
      bumpViewCount(id);
      res.json(toSnippetView(snippet, req.user?.id));
    }),
  );

  app.get(
    "/api/snippets/:id/collections",
    authMiddleware,
    asyncHandler("GET /api/snippets/:id/collections", "Failed to fetch snippet collections", async (req, res) => {
      const id = parseId(req.params.id);
      const snippet = await storage.getSnippet(id);
      if (!snippet || !canViewSnippet(snippet, req.user)) {
        throw new HttpError(404, "Snippet not found");
      }
      const collectionIds = await storage.getSnippetCollectionIds(id, req.user!.id);
      res.json({ collectionIds });
    }),
  );

  app.post(
    "/api/snippets",
    authMiddleware,
    asyncHandler("POST /api/snippets", "Failed to create snippet", async (req, res) => {
      const dto = createSnippetSchema.parse(req.body ?? {});
      await requireQuota(req.user!.id, {
        snippets: 1,
        publicSnippets: dto.isPublic ? 1 : 0,
        codeBytes: codeBytes(dto.code),
      });
      const snippet = await storage.createSnippet({ ...dto, userId: req.user!.id });
      auditVisibility(req, snippet.id, false, snippet.isPublic);
      res.status(201).json(toSnippetView(snippet, req.user!.id));
    }),
  );

  app.put(
    "/api/snippets/:id",
    authMiddleware,
    asyncHandler("PUT /api/snippets/:id", "Failed to update snippet", async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await requireOwnedSnippet(id, req.user!.id, "Not found");
      const dto = updateSnippetSchema.parse(req.body ?? {});
      await requireQuota(req.user!.id, {
        publicSnippets: dto.isPublic && !existing.isPublic ? 1 : 0,
        codeBytes: codeBytes(dto.code) - codeBytes(existing.code),
      });
      const updated = await storage.updateSnippet(id, dto);
      auditVisibility(req, id, existing.isPublic, updated.isPublic);
      res.json(toSnippetView(updated, req.user!.id));
    }),
  );

  app.delete(
    "/api/snippets/:id",
    authMiddleware,
    asyncHandler("DELETE /api/snippets/:id", "Failed to delete snippet", async (req, res) => {
      const id = parseId(req.params.id);
      await requireOwnedSnippet(id, req.user!.id);
      await storage.deleteSnippet(id);
      audit(req, "snippet.delete", { snippet: id });
      res.status(204).send();
    }),
  );

  // ─── Favorites, Sharing & Publishing ──────────────────────────

  app.post(
    "/api/snippets/:id/favorite",
    authMiddleware,
    asyncHandler("POST /api/snippets/:id/favorite", "Failed to toggle favorite status", async (req, res) => {
      const id = parseId(req.params.id);
      await requireOwnedSnippet(id, req.user!.id);
      const updated = await storage.toggleSnippetFavorite(id);
      res.json(toSnippetView(updated, req.user!.id));
    }),
  );

  app.post(
    "/api/snippets/:id/share",
    authMiddleware,
    asyncHandler("POST /api/snippets/:id/share", "Failed to share snippet", async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await requireOwnedSnippet(id, req.user!.id, "Not found");
      const shareId = existing.shareId || (await storage.generateShareId(id));
      if (!existing.shareId) audit(req, "snippet.share", { snippet: id });
      res.json({ shareId });
    }),
  );

  app.post(
    "/api/snippets/:id/publish",
    authMiddleware,
    asyncHandler("POST /api/snippets/:id/publish", "Failed to publish snippet", async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await requireOwnedSnippet(id, req.user!.id, "Not found");
      // The wanted state is required: a toggle on an out-of-date page could publish by accident.
      const { isPublic } = setVisibilitySchema.parse(req.body ?? {});
      await requireQuota(req.user!.id, { publicSnippets: isPublic && !existing.isPublic ? 1 : 0 });
      const updated = await storage.setSnippetPublic(id, isPublic);
      auditVisibility(req, id, existing.isPublic, updated.isPublic);
      res.json(toSnippetView(updated, req.user!.id));
    }),
  );

  app.get(
    "/api/shared/:shareId/raw",
    asyncHandler("GET /api/shared/:shareId/raw", "Failed to fetch raw shared snippet", async (req, res) => {
      const snippet = await storage.getSnippetByShareId(parseRouteParam(req.params.shareId));
      if (!snippet) throw new HttpError(404, "Not found");
      if (!snippet.isPublic) throw new HttpError(403, "Forbidden");
      bumpViewCount(snippet.id);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Content-Disposition", `inline; filename="${snippetFilename(snippet.title, snippet.language)}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(snippet.code);
    }),
  );

  app.get(
    "/api/shared/:shareId",
    asyncHandler("GET /api/shared/:shareId", "Failed to fetch shared snippet", async (req, res) => {
      const snippet = await storage.getSnippetByShareId(parseRouteParam(req.params.shareId));
      if (!snippet) throw new HttpError(404, "Not found");
      if (!snippet.isPublic) throw new HttpError(403, "Forbidden");
      bumpViewCount(snippet.id);
      res.json(toSnippetView(snippet));
    }),
  );

  // ─── Public Snippets ──────────────────────────────────────────

  app.get(
    "/api/public/snippets",
    optionalAuthMiddleware,
    asyncHandler("GET /api/public/snippets", "Failed to get public snippets", async (req, res) => {
      const filters = buildSnippetFilters(req.query, { isPublic: true, ...PUBLIC_LIST_BOUNDS });
      delete filters.favorites;
      const snippets = await storage.getSnippets(filters);
      res.json(snippets.map((s) => toSnippetView(s, req.user?.id)));
    }),
  );

  app.get(
    "/api/public/snippets/:id",
    optionalAuthMiddleware,
    asyncHandler("GET /api/public/snippets/:id", "Failed to get public snippet", async (req, res) => {
      const id = parseId(req.params.id);
      const snippet = await storage.getSnippet(id);
      if (!snippet || !snippet.isPublic) {
        throw new HttpError(404, "Snippet not found or not public");
      }
      res.json(toSnippetView(snippet, req.user?.id));
    }),
  );

  // ─── Languages, Tags & Library Meta ───────────────────────────

  app.get(
    "/api/meta",
    optionalAuthMiddleware,
    asyncHandler("GET /api/meta", "Failed to fetch library metadata", async (req, res) => {
      const rawVisibility = req.query.visibility;
      const visibility =
        req.user && (rawVisibility === "private" || rawVisibility === "public")
          ? rawVisibility
          : undefined;
      const meta = await storage.getMeta(req.user?.id, visibility);
      res.json(meta);
    }),
  );

  app.get(
    "/api/languages",
    optionalAuthMiddleware,
    asyncHandler("GET /api/languages", "Failed to fetch languages", async (req, res) => {
      const langs = await storage.getLanguages(req.user?.id);
      res.json(langs);
    }),
  );

  app.get(
    "/api/tags",
    optionalAuthMiddleware,
    asyncHandler("GET /api/tags", "Failed to fetch tags", async (req, res) => {
      const tags = await storage.getTags(req.user?.id);
      res.json(tags);
    }),
  );
}
