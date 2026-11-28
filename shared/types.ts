import type { Comment, Snippet } from "./schema";

// What GET /api/snippets/:id/comments returns: the author's display name
// instead of their Firebase UID, which is never sent to other users.
export type CommentView = Omit<Comment, "userId"> & { authorName: string };

// What every snippet endpoint returns: an isOwner flag for the caller
// instead of the owner's Firebase UID, which is never sent to clients.
export type SnippetView = Omit<Snippet, "userId"> & { isOwner: boolean };
