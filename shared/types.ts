import type { Collection, CollectionWithCount, Comment, Snippet, User } from "./schema";

// User API responses retain the caller's profile and omit unused timestamps.
export type UserView = Omit<User, "createdAt" | "updatedAt">;

// Collection API responses never include the owner's Firebase UID.
export type CollectionView = Omit<Collection, "userId">;
export type CollectionWithCountView = Omit<CollectionWithCount, "userId">;

// What GET /api/snippets/:id/comments returns: the author's display name
// instead of their Firebase UID, which is never sent to other users. Display
// names are chosen freely, so isSnippetOwner says whether the author owns the
// snippet. canDelete is true for the author and the owner of the snippet.
export type CommentView = Omit<Comment, "userId"> & {
  authorName: string;
  isSnippetOwner: boolean;
  canDelete: boolean;
};

// What every snippet endpoint returns: an isOwner flag for the caller
// instead of the owner's Firebase UID, which is never sent to clients.
export type SnippetView = Omit<Snippet, "userId"> & { isOwner: boolean };
