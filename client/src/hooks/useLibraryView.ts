import { useSearchParams } from "wouter";
import type { VisibilityFilter } from "@/hooks/useSnippets";

/** Which part of Your Snippets is open. Lives in the URL so reload, Back and bookmarks work. */
export function useLibraryView() {
  const [params] = useSearchParams();
  const raw = params.get("visibility");
  const visibility: VisibilityFilter = raw === "private" || raw === "public" ? raw : "all";
  return { visibility, favoritesOnly: params.get("favorites") === "1" };
}

export function libraryHref(visibility: VisibilityFilter, favoritesOnly = false): string {
  const q = new URLSearchParams();
  if (visibility !== "all") q.set("visibility", visibility);
  if (favoritesOnly) q.set("favorites", "1");
  const s = q.toString();
  return s ? `/?${s}` : "/";
}

export function metaQueryUrl(visibility: VisibilityFilter): string {
  return visibility === "private" || visibility === "public"
    ? `/api/meta?visibility=${visibility}`
    : "/api/meta";
}
