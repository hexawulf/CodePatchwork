import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, invalidateSnippetQueries } from "@/lib/queryClient";
import type { InsertSnippet, LibraryMeta } from "@shared/schema";
import type { SnippetView as Snippet } from "@shared/types";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { DEMO_READ_ONLY_MESSAGE, isDemoMode } from "@/demo/demoMode";

interface SnippetContextType {
  // Unified library filter state
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  selectedLanguages: string[];
  toggleLanguage: (language: string) => void;
  setSelectedLanguages: (languages: string[]) => void;
  selectedTags: string[];
  toggleTag: (tag: string) => void;
  setSelectedTags: (tags: string[]) => void;
  clearFilters: () => void;

  // Global UI overlays (single instances, zero per-card modal overhead)
  inspectedSnippet: Snippet | null;
  openInspector: (snippet: Snippet) => void;
  closeInspector: () => void;
  editingSnippet: Snippet | null;
  isEditorOpen: boolean;
  openCreateEditor: () => void;
  openEditEditor: (snippet: Snippet) => void;
  closeEditor: () => void;
  publishConfirmSnippet: Snippet | null;
  requestTogglePublic: (snippet: Snippet) => void;
  confirmPublish: (snippet: Snippet) => void;
  cancelPublishConfirm: () => void;
  focusAfterVisibilityRemoval: () => void;
  pendingVisibilityIds: ReadonlySet<number>;
  isCommandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  isImportExportOpen: boolean;
  setImportExportOpen: (open: boolean) => void;
  isAboutOpen: boolean;
  setAboutOpen: (open: boolean) => void;

  // CRUD & optimistic mutations
  createSnippet: (snippet: InsertSnippet) => Promise<Snippet>;
  updateSnippet: (id: number, snippet: Omit<InsertSnippet, "userId">) => Promise<Snippet>;
  duplicateSnippet: (snippet: Snippet) => Promise<Snippet>;
  saveCopy: (snippet: Snippet, onView?: () => void) => Promise<Snippet | undefined>;
  deleteSnippet: (id: number) => Promise<void>;
  toggleFavorite: (id: number) => Promise<void>;
  togglePublic: (id: number) => Promise<Snippet | undefined>;
}

const SnippetContext = createContext<SnippetContextType | undefined>(undefined);

function isSnippetListKey(key: readonly unknown[]): boolean {
  const first = key[0];
  return (
    typeof first === "string" &&
    (first === "/api/snippets" ||
      first.startsWith("/api/snippets?") ||
      first === "/api/public/snippets" ||
      first.startsWith("/api/public/snippets?") ||
      (first === "/api/collections" && key[2] === "snippets"))
  );
}

function isMetaKey(key: readonly unknown[]): boolean {
  const first = key[0];
  return typeof first === "string" && first.startsWith("/api/meta");
}

function findNeighborSnippetId(snippetId: number): number | null {
  if (typeof document === "undefined") return null;
  const cards = Array.from(document.querySelectorAll<HTMLElement>("main article[data-snippet-id]"));
  const idx = cards.findIndex((el) => Number(el.dataset.snippetId) === snippetId);
  if (idx === -1) return null;
  const next = cards[idx + 1] ?? cards[idx - 1];
  return next ? Number(next.dataset.snippetId) : null;
}

function moveFocusAfterRemoval(removedId: number, neighborId: number | null): void {
  if (typeof document === "undefined") return;
  // Don't steal focus while a dialog/drawer is open, or if the card is still in the view.
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
  if (document.querySelector(`main article[data-snippet-id="${removedId}"]`)) return;

  if (neighborId !== null) {
    const nextBtn = document.querySelector<HTMLElement>(
      `main article[data-snippet-id="${neighborId}"] button`,
    );
    if (nextBtn) {
      nextBtn.focus();
      return;
    }
  }
  const heading = document.querySelector<HTMLElement>("main h1");
  if (heading) {
    heading.focus();
  }
}

export function SnippetProvider({ children }: { children: ReactNode }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const [inspectedSnippet, setInspectedSnippet] = useState<Snippet | null>(null);
  const [editingSnippet, setEditingSnippet] = useState<Snippet | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [publishConfirmSnippet, setPublishConfirmSnippet] = useState<Snippet | null>(null);
  const [pendingVisibilityIds, setPendingVisibilityIds] = useState<Set<number>>(() => new Set());
  const inFlightVisibilityRef = useRef<Set<number>>(new Set());
  const pendingFocusRemovalRef = useRef<{ removedId: number; neighborId: number | null } | null>(
    null,
  );
  const [isCommandOpen, setCommandOpen] = useState(false);
  const [isImportExportOpen, setImportExportOpen] = useState(false);
  const [isAboutOpen, setAboutOpen] = useState(false);

  const { toast } = useToast();
  const queryClient = useQueryClient();

  const toggleLanguage = useCallback((lang: string) => {
    setSelectedLanguages((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang],
    );
  }, []);

  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }, []);

  const clearFilters = useCallback(() => {
    setSearchTerm("");
    setSelectedLanguages([]);
    setSelectedTags([]);
  }, []);

  const [location] = useLocation();
  const prevRouteRef = useRef(location.replace(/^\/demo(?=\/|$)/, "") || "/");
  useEffect(() => {
    const current = location.replace(/^\/demo(?=\/|$)/, "") || "/";
    const prev = prevRouteRef.current;
    prevRouteRef.current = current;
    if ((prev === "/" && current === "/explore") || (prev === "/explore" && current === "/")) {
      clearFilters();
    }
  }, [location, clearFilters]);

  const patchCachedSnippets = useCallback(
    (updater: (list: Snippet[], queryKey: readonly unknown[]) => Snippet[]) => {
      const snapshots: Array<[readonly unknown[], Snippet[] | undefined]> = [];
      for (const query of queryClient.getQueryCache().findAll()) {
        if (!isSnippetListKey(query.queryKey)) continue;
        const prev = queryClient.getQueryData<Snippet[]>(query.queryKey);
        if (Array.isArray(prev)) {
          snapshots.push([query.queryKey, prev]);
          queryClient.setQueryData<Snippet[]>(query.queryKey, updater(prev, query.queryKey));
        }
      }
      return snapshots;
    },
    [queryClient],
  );

  const patchCachedMetaCounts = useCallback(
    (deltaPublic: number) => {
      const snapshots: Array<[readonly unknown[], LibraryMeta | undefined]> = [];
      for (const query of queryClient.getQueryCache().findAll()) {
        if (!isMetaKey(query.queryKey)) continue;
        const prev = queryClient.getQueryData<LibraryMeta>(query.queryKey);
        if (prev?.counts) {
          snapshots.push([query.queryKey, prev]);
          const nextPublic = Math.min(
            prev.counts.total,
            Math.max(0, prev.counts.public + deltaPublic),
          );
          queryClient.setQueryData<LibraryMeta>(query.queryKey, {
            ...prev,
            counts: { ...prev.counts, public: nextPublic },
          });
        }
      }
      return snapshots;
    },
    [queryClient],
  );

  const restoreSnapshots = useCallback(
    <T,>(snapshots?: Array<[readonly unknown[], T | undefined]>) => {
      if (!snapshots) return;
      for (const [key, data] of snapshots) {
        queryClient.setQueryData(key, data);
      }
    },
    [queryClient],
  );

  const createSnippetMutation = useMutation({
    mutationFn: (snippet: InsertSnippet) => apiRequest<Snippet>("POST", "/api/snippets", snippet),
    onSuccess: (created) => {
      invalidateSnippetQueries(queryClient);
      toast({
        title: created.isPublic ? "Saved as public" : "Saved as private",
        description: created.isPublic
          ? "Anyone can find this snippet in the public gallery."
          : "Only you can see this snippet.",
      });
    },
    onError: (error) => {
      toast({
        title: "Error creating snippet",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const updateSnippetMutation = useMutation({
    mutationFn: ({ id, snippet }: { id: number; snippet: Omit<InsertSnippet, "userId"> }) =>
      apiRequest<Snippet>("PUT", `/api/snippets/${id}`, snippet),
    onSuccess: (updated) => {
      setInspectedSnippet((cur) => (cur?.id === updated.id ? updated : cur));
      invalidateSnippetQueries(queryClient);
      toast({
        title: "Snippet updated",
        description: "Your changes have been saved.",
      });
    },
    onError: (error) => {
      toast({
        title: "Error updating snippet",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const deleteSnippetMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest<void>("DELETE", `/api/snippets/${id}`, undefined, { expectJson: false }),
    onMutate: async (id) => {
      const snapshots = patchCachedSnippets((list) => list.filter((s) => s.id !== id));
      setInspectedSnippet((cur) => (cur?.id === id ? null : cur));
      return { snapshots };
    },
    onSuccess: () => {
      invalidateSnippetQueries(queryClient);
      toast({
        title: "Snippet deleted",
        description: "The snippet has been permanently deleted.",
      });
    },
    onError: (error, _id, ctx) => {
      restoreSnapshots(ctx?.snapshots);
      toast({
        title: "Error deleting snippet",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const toggleFavoriteMutation = useMutation({
    mutationFn: (id: number) => apiRequest<Snippet>("POST", `/api/snippets/${id}/favorite`),
    onMutate: async (id) => {
      const snapshots = patchCachedSnippets((list) =>
        list.map((s) => (s.id === id ? { ...s, isFavorite: !s.isFavorite } : s)),
      );
      setInspectedSnippet((cur) => (cur?.id === id ? { ...cur, isFavorite: !cur.isFavorite } : cur));
      return { snapshots };
    },
    onSuccess: (updated) => {
      setInspectedSnippet((cur) => (cur?.id === updated.id ? updated : cur));
      invalidateSnippetQueries(queryClient);
    },
    onError: (error, _id, ctx) => {
      restoreSnapshots(ctx?.snapshots);
      toast({
        title: "Error updating favorite",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const applyVisibilityToCaches = useCallback(
    (id: number, targetIsPublic: boolean) => {
      const snippetSnapshots = patchCachedSnippets((list, queryKey) => {
        const first = typeof queryKey[0] === "string" ? queryKey[0] : "";
        if (first.includes("visibility=private") && targetIsPublic) {
          return list.filter((s) => s.id !== id);
        }
        if (
          (first.includes("visibility=public") || first.startsWith("/api/public/snippets")) &&
          !targetIsPublic
        ) {
          return list.filter((s) => s.id !== id);
        }
        return list.map((s) => (s.id === id ? { ...s, isPublic: targetIsPublic } : s));
      });
      const metaSnapshots = patchCachedMetaCounts(targetIsPublic ? 1 : -1);
      return { snippetSnapshots, metaSnapshots };
    },
    [patchCachedSnippets, patchCachedMetaCounts],
  );

  const runVisibilityToggle = useCallback(
    async (
      id: number,
      currentIsPublic?: boolean,
      options?: { isUndo?: boolean; deferFocus?: boolean },
    ): Promise<Snippet | undefined> => {
      if (inFlightVisibilityRef.current.has(id)) return undefined;
      inFlightVisibilityRef.current.add(id);
      setPendingVisibilityIds(new Set(inFlightVisibilityRef.current));

      let knownIsPublic = currentIsPublic;
      if (knownIsPublic === undefined) {
        for (const query of queryClient.getQueryCache().findAll()) {
          if (!isSnippetListKey(query.queryKey)) continue;
          const list = queryClient.getQueryData<Snippet[]>(query.queryKey);
          const found = Array.isArray(list) ? list.find((s) => s.id === id) : undefined;
          if (found) {
            knownIsPublic = found.isPublic === true;
            break;
          }
        }
      }

      const neighborId = findNeighborSnippetId(id);
      const targetIsPublic = knownIsPublic !== undefined ? !knownIsPublic : undefined;

      const prevInspected = inspectedSnippet;
      const cacheSnapshots =
        targetIsPublic !== undefined ? applyVisibilityToCaches(id, targetIsPublic) : undefined;
      if (targetIsPublic !== undefined) {
        setInspectedSnippet((cur) => (cur?.id === id ? { ...cur, isPublic: targetIsPublic } : cur));
      }

      if (options?.deferFocus) {
        pendingFocusRemovalRef.current = { removedId: id, neighborId };
      } else {
        requestAnimationFrame(() => moveFocusAfterRemoval(id, neighborId));
      }

      try {
        const updated = await apiRequest<Snippet>("POST", `/api/snippets/${id}/publish`);
        const resolvedIsPublic = updated.isPublic === true;
        setInspectedSnippet((cur) => (cur?.id === updated.id ? updated : cur));

        if (targetIsPublic !== undefined && targetIsPublic !== resolvedIsPublic) {
          restoreSnapshots(cacheSnapshots?.snippetSnapshots);
          restoreSnapshots(cacheSnapshots?.metaSnapshots);
          applyVisibilityToCaches(id, resolvedIsPublic);
        }

        void invalidateSnippetQueries(queryClient);

        if (!resolvedIsPublic) {
          let undone = false;
          const handle = toast({
            title: "Snippet set to private",
            description: "Only you can see this snippet now. Existing share links stop working.",
            action: (
              <ToastAction
                altText="Undo making snippet private"
                onClick={() => {
                  if (undone) return;
                  undone = true;
                  handle.dismiss();
                  void runVisibilityToggle(updated.id, false, { isUndo: true });
                }}
              >
                Undo
              </ToastAction>
            ),
          });
        } else {
          toast({
            title: options?.isUndo ? "Restored to public" : "Snippet published",
            description: "Anyone can find and copy this snippet in the public gallery.",
          });
        }

        return updated;
      } catch (error) {
        restoreSnapshots(cacheSnapshots?.snippetSnapshots);
        restoreSnapshots(cacheSnapshots?.metaSnapshots);
        setInspectedSnippet(prevInspected);
        toast({
          title: "Error updating visibility",
          description: error instanceof Error ? error.message : "Failed to update visibility",
          variant: "destructive",
        });
        return undefined;
      } finally {
        inFlightVisibilityRef.current.delete(id);
        setPendingVisibilityIds(new Set(inFlightVisibilityRef.current));
      }
    },
    [applyVisibilityToCaches, inspectedSnippet, queryClient, restoreSnapshots, toast],
  );

  const requestTogglePublic = useCallback(
    (snippet: Snippet) => {
      if (inFlightVisibilityRef.current.has(snippet.id)) return;
      if (snippet.isPublic) {
        void runVisibilityToggle(snippet.id, true);
      } else {
        setPublishConfirmSnippet(snippet);
      }
    },
    [runVisibilityToggle],
  );

  const confirmPublish = useCallback(
    (snippet: Snippet) => {
      setPublishConfirmSnippet(null);
      void runVisibilityToggle(snippet.id, false, { deferFocus: true });
    },
    [runVisibilityToggle],
  );

  const cancelPublishConfirm = useCallback(() => {
    setPublishConfirmSnippet(null);
  }, []);

  const focusAfterVisibilityRemoval = useCallback(() => {
    const pending = pendingFocusRemovalRef.current;
    pendingFocusRemovalRef.current = null;
    if (!pending) return;
    requestAnimationFrame(() => moveFocusAfterRemoval(pending.removedId, pending.neighborId));
  }, []);

  const openCreateEditor = useCallback(() => {
    if (isDemoMode()) {
      toast({ title: "Demo", description: DEMO_READ_ONLY_MESSAGE, variant: "destructive" });
      return;
    }
    setEditingSnippet(null);
    setIsEditorOpen(true);
  }, [toast]);

  const openEditEditor = useCallback(
    (snippet: Snippet) => {
      if (isDemoMode()) {
        toast({ title: "Demo", description: DEMO_READ_ONLY_MESSAGE, variant: "destructive" });
        return;
      }
      setEditingSnippet(snippet);
      setIsEditorOpen(true);
    },
    [toast],
  );

  const closeEditor = useCallback(() => {
    setIsEditorOpen(false);
    setEditingSnippet(null);
  }, []);

  const duplicateSnippet = useCallback(
    async (snippet: Snippet) => {
      return createSnippetMutation.mutateAsync({
        title: `${snippet.title} (Copy)`,
        code: snippet.code,
        language: snippet.language,
        description: snippet.description ?? null,
        tags: snippet.tags ?? [],
        isFavorite: false,
        isPublic: false,
      });
    },
    [createSnippetMutation],
  );

  const saveCopy = useCallback(
    async (snippet: Snippet, onView?: () => void): Promise<Snippet | undefined> => {
      if (isDemoMode()) {
        toast({ title: "Demo", description: DEMO_READ_ONLY_MESSAGE, variant: "destructive" });
        return undefined;
      }
      try {
        const created = await apiRequest<Snippet>("POST", "/api/snippets", {
          title: snippet.title,
          code: snippet.code,
          language: snippet.language,
          description: snippet.description ?? null,
          tags: snippet.tags ?? [],
          isFavorite: false,
          isPublic: false,
        });
        void invalidateSnippetQueries(queryClient);
        const handle = toast({
          title: "Saved a private copy",
          description: `"${created.title}" is now in your private snippets.`,
          action: onView ? (
            <ToastAction
              altText="View private snippets"
              onClick={() => {
                handle.dismiss();
                onView();
              }}
            >
              View
            </ToastAction>
          ) : undefined,
        });
        return created;
      } catch (error) {
        toast({
          title: "Error saving copy",
          description: error instanceof Error ? error.message : "Could not save a copy.",
          variant: "destructive",
        });
        return undefined;
      }
    },
    [queryClient, toast],
  );

  return (
    <SnippetContext.Provider
      value={{
        searchTerm,
        setSearchTerm,
        selectedLanguages,
        toggleLanguage,
        setSelectedLanguages,
        selectedTags,
        toggleTag,
        setSelectedTags,
        clearFilters,
        inspectedSnippet,
        openInspector: setInspectedSnippet,
        closeInspector: () => setInspectedSnippet(null),
        editingSnippet,
        isEditorOpen,
        openCreateEditor,
        openEditEditor,
        closeEditor,
        publishConfirmSnippet,
        requestTogglePublic,
        confirmPublish,
        cancelPublishConfirm,
        focusAfterVisibilityRemoval,
        pendingVisibilityIds,
        isCommandOpen,
        setCommandOpen,
        isImportExportOpen,
        setImportExportOpen,
        isAboutOpen,
        setAboutOpen,
        createSnippet: (snippet) => createSnippetMutation.mutateAsync(snippet),
        updateSnippet: (id, snippet) => updateSnippetMutation.mutateAsync({ id, snippet }),
        duplicateSnippet,
        saveCopy,
        deleteSnippet: (id) => deleteSnippetMutation.mutateAsync(id),
        toggleFavorite: async (id) => {
          await toggleFavoriteMutation.mutateAsync(id);
        },
        togglePublic: (id) => runVisibilityToggle(id),
      }}
    >
      {children}
    </SnippetContext.Provider>
  );
}

export function useSnippetContext() {
  const context = useContext(SnippetContext);
  if (context === undefined) {
    throw new Error("useSnippetContext must be used within a SnippetProvider");
  }
  return context;
}

export type { Snippet };
