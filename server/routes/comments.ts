import type { Express } from "express";
import { audit } from "../audit";
import { storage } from "../storage";
import { authMiddleware, optionalAuthMiddleware } from "../middleware/auth";
import {
  HttpError,
  asyncHandler,
  canViewSnippet,
  parseId,
  requireComment,
  toCommentView,
} from "./helpers";
import { commentSchema } from "./validation";

export function registerCommentRoutes(app: Express): void {
  app.get(
    "/api/snippets/:snippetId/comments",
    optionalAuthMiddleware,
    asyncHandler("GET /api/snippets/:id/comments", "Failed to fetch comments", async (req, res) => {
      const snippetId = parseId(req.params.snippetId);
      const snippet = await storage.getSnippet(snippetId);
      if (!snippet || !canViewSnippet(snippet, req.user)) {
        throw new HttpError(404, "Snippet not found");
      }
      const comments = await storage.getCommentsBySnippetId(snippetId);
      res.json(comments.map((c) => toCommentView(c, snippet, req.user?.id)));
    }),
  );

  app.post(
    "/api/snippets/:snippetId/comments",
    authMiddleware,
    asyncHandler("POST /api/snippets/:id/comments", "Failed to create comment", async (req, res) => {
      const snippetId = parseId(req.params.snippetId);
      const snippet = await storage.getSnippet(snippetId);
      if (!snippet || !canViewSnippet(snippet, req.user)) {
        throw new HttpError(404, "Snippet not found");
      }
      const { content } = commentSchema.parse(req.body ?? {});
      const created = await storage.createComment({ content, snippetId, userId: req.user!.id });
      res
        .status(201)
        .json(toCommentView({ ...created, displayName: req.user!.displayName }, snippet, req.user!.id));
    }),
  );

  app.put(
    "/api/comments/:id",
    authMiddleware,
    asyncHandler("PUT /api/comments/:id", "Failed to update comment", async (req, res) => {
      const id = parseId(req.params.id);
      const { comment, snippet } = await requireComment(id, req.user!);
      if (!canViewSnippet(snippet, req.user)) throw new HttpError(404, "Not found");
      if (comment.userId !== req.user!.id) throw new HttpError(403, "Forbidden");
      // Only the text may change; snippetId and userId are fixed at creation.
      const { content } = commentSchema.parse(req.body ?? {});
      const updated = await storage.updateComment(id, { content });
      res.json(toCommentView({ ...updated, displayName: req.user!.displayName }, snippet, req.user!.id));
    }),
  );

  app.delete(
    "/api/comments/:id",
    authMiddleware,
    asyncHandler("DELETE /api/comments/:id", "Failed to delete comment", async (req, res) => {
      const id = parseId(req.params.id);
      const { comment, snippet } = await requireComment(id, req.user!);
      // The author, and the owner of the snippet the comment is on.
      if (comment.userId !== req.user!.id && snippet.userId !== req.user!.id) {
        throw new HttpError(403, "Forbidden");
      }
      await storage.deleteComment(id);
      audit(req, "comment.delete", { comment: id, snippet: snippet.id });
      res.status(204).send();
    }),
  );
}
