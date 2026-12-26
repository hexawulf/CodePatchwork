import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SnippetView as Snippet } from "@shared/types";

export type VisibilityFilter = "all" | "public" | "private";

interface UseSnippetsOptions {
  search?: string;
  languages?: string[] | null;
  tags?: string[] | null;
  favoritesOnly?: boolean;
  visibility?: VisibilityFilter;
  enabled?: boolean;
}

export function useSnippets({
  search,
  languages,
  tags,
  favoritesOnly,
  visibility = "all",
  enabled = true,
}: UseSnippetsOptions = {}) {
  const queryClient = useQueryClient();
  const queryParams = new URLSearchParams();

  if (search) queryParams.append("search", search);
  languages?.forEach((lang) => queryParams.append("language", lang));
  tags?.forEach((tag) => queryParams.append("tag", tag));
  if (favoritesOnly) queryParams.append("favorites", "true");
  if (visibility === "public" || visibility === "private") {
    queryParams.append("visibility", visibility);
  }

  const queryString = queryParams.toString();
  const queryUrl = queryString ? `/api/snippets?${queryString}` : "/api/snippets";

  const { data, isLoading, isFetching, isPlaceholderData, error, refetch } = useQuery<Snippet[]>({
    queryKey: [queryUrl],
    enabled,
    retry: 1,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    placeholderData: (previousData) => {
      const allCached = queryClient.getQueryData<Snippet[]>(["/api/snippets"]);
      if (allCached && !search && !languages?.length && !tags?.length) {
        return allCached.filter((s) => {
          if (favoritesOnly && !s.isFavorite) return false;
          if (visibility === "public") return s.isPublic === true;
          if (visibility === "private") return s.isPublic !== true;
          return true;
        });
      }
      return previousData;
    },
  });

  return {
    snippets: data ?? [],
    isLoading,
    isFetching,
    isPlaceholderData,
    error,
    refetch,
  };
}
