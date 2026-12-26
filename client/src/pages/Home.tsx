import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import Layout from "@/components/Layout";
import SnippetGrid from "@/components/SnippetGrid";
import FilterBadges from "@/components/FilterBadges";
import VisibilityTabs from "@/components/VisibilityTabs";
import { useSnippets } from "@/hooks/useSnippets";
import { libraryHref, metaQueryUrl, useLibraryView } from "@/hooks/useLibraryView";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Code2, Globe, Grid3X3, List, Filter, Lock, Plus, Star, Upload } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LibraryMeta } from "@shared/schema";
import { useSnippetContext } from "@/contexts/SnippetContext";
import { usePreferences } from "@/contexts/PreferencesContext";
import { SORT_OPTIONS, type SortOrder } from "@/lib/constants";
import { sortSnippets } from "@/lib/snippets";

export default function Home() {
  const {
    searchTerm,
    setSearchTerm,
    selectedLanguages,
    toggleLanguage,
    selectedTags,
    toggleTag,
    clearFilters,
    openCreateEditor,
    setImportExportOpen,
  } = useSnippetContext();
  const { visibility, favoritesOnly } = useLibraryView();
  const [, navigate] = useLocation();
  const setFavoritesOnly = (v: boolean) => navigate(libraryHref(visibility, v));
  const { prefs } = usePreferences();

  const [viewMode, setViewMode] = useState<"grid" | "list">(prefs.defaultViewMode);
  const [sortOrder, setSortOrder] = useState<SortOrder>("recent");

  useEffect(() => {
    setViewMode(prefs.defaultViewMode);
  }, [prefs.defaultViewMode]);

  // Single-key g / l shortcuts for Grid / List view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      ) {
        return;
      }
      if (e.key === "g") setViewMode("grid");
      if (e.key === "l") setViewMode("list");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const { data: meta } = useQuery<LibraryMeta>({
    queryKey: [metaQueryUrl(visibility)],
    placeholderData: keepPreviousData,
  });

  const { snippets, isLoading, isFetching, isPlaceholderData, error } = useSnippets({
    search: searchTerm,
    languages: selectedLanguages.length ? selectedLanguages : null,
    tags: selectedTags.length ? selectedTags : null,
    favoritesOnly,
    visibility,
  });

  const sortedSnippets = useMemo(() => sortSnippets(snippets, sortOrder), [snippets, sortOrder]);

  const privateSnippets = useMemo(
    () => sortedSnippets.filter((s) => !s.isPublic),
    [sortedSnippets],
  );
  const publicSnippets = useMemo(
    () => sortedSnippets.filter((s) => s.isPublic),
    [sortedSnippets],
  );
  const grouped = visibility === "all" && privateSnippets.length > 0 && publicSnippets.length > 0;

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    selectedLanguages.length > 0 ||
    selectedTags.length > 0 ||
    favoritesOnly;

  const clearAllFilters = () => {
    clearFilters();
    navigate(libraryHref(visibility));
  };

  const subtitle =
    visibility === "private"
      ? "Only you can see these."
      : visibility === "public"
        ? "Anyone can find these in the public gallery."
        : "Everything you have saved. Private snippets are visible only to you.";

  const privateTotal = meta ? meta.counts.total - meta.counts.public : undefined;
  const publicTotal = meta ? meta.counts.public : undefined;

  const emptyState = (() => {
    if (hasActiveFilters) {
      return (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Code2 className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mb-1 text-base font-semibold text-foreground">No matching snippets</h3>
          <p className="mx-auto mb-5 max-w-sm text-sm text-muted-foreground">
            Try removing a filter or changing your search.
          </p>
          <Button size="sm" variant="outline" onClick={clearAllFilters}>
            Clear filters
          </Button>
        </div>
      );
    }

    if (visibility === "private") {
      return (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mb-1 text-base font-semibold text-foreground">No private snippets</h3>
          <p className="mx-auto mb-5 max-w-sm text-sm text-muted-foreground">
            New snippets start here. Only you can see them.
          </p>
          <Button size="sm" onClick={openCreateEditor} className="gap-1.5">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Snippet
          </Button>
        </div>
      );
    }

    if (visibility === "public") {
      return (
        <div className="rounded-xl border border-dashed border-border bg-card/60 p-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Globe className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mb-1 text-base font-semibold text-foreground">Nothing published yet</h3>
          <p className="mx-auto mb-5 max-w-sm text-sm text-muted-foreground">
            Publish a snippet to share it in the public gallery.
          </p>
          <Button size="sm" variant="outline" asChild>
            <Link href={libraryHref("private")}>Show private snippets</Link>
          </Button>
        </div>
      );
    }

    return (
      <div className="rounded-xl border border-dashed border-border bg-card/60 p-12 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Code2 className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="mb-1 text-base font-semibold text-foreground">Save your first snippet</h3>
        <p className="mx-auto mb-5 max-w-sm text-sm text-muted-foreground">
          It stays private until you publish it.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" onClick={openCreateEditor} className="gap-1.5">
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Snippet
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setImportExportOpen(true)}
            className="gap-1.5"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Import
          </Button>
        </div>
      </div>
    );
  })();

  return (
    <Layout>
      <div className="mb-4">
        <div className="flex items-center gap-2.5">
          <h1
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-foreground focus:outline-none"
          >
            Your Snippets
          </h1>
          {isFetching && !isLoading && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-primary" title="Syncing" />
          )}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
      </div>

      <div className="mb-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <VisibilityTabs active={visibility} favoritesOnly={favoritesOnly} counts={meta?.counts} />

        <div className="flex flex-nowrap items-center gap-1.5 sm:flex-wrap sm:gap-2">
          {/* Languages Filter */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-9 shrink-0 gap-1.5 bg-card px-2.5 sm:px-3"
              >
                <Filter className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Languages</span>
                {selectedLanguages.length > 0 && (
                  <Badge variant="secondary" className="ml-0.5 rounded-full px-1.5 py-0 text-[11px]">
                    {selectedLanguages.length}
                  </Badge>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52 max-h-80 overflow-y-auto">
              <DropdownMenuLabel>Languages</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {(meta?.languages ?? []).length === 0 ? (
                <div className="px-2 py-2 text-xs text-muted-foreground">No languages yet</div>
              ) : (
                meta!.languages.map(({ name, count }) => (
                  <DropdownMenuCheckboxItem
                    key={name}
                    checked={selectedLanguages.includes(name)}
                    onCheckedChange={() => toggleLanguage(name)}
                  >
                    <span className="flex w-full items-center justify-between">
                      <span className="capitalize">{name}</span>
                      <span className="text-xs text-muted-foreground">{count}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Tags Filter */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-9 shrink-0 gap-1.5 bg-card px-2.5 sm:px-3"
              >
                Tags
                {selectedTags.length > 0 && (
                  <Badge variant="secondary" className="ml-0.5 rounded-full px-1.5 py-0 text-[11px]">
                    {selectedTags.length}
                  </Badge>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52 max-h-80 overflow-y-auto">
              <DropdownMenuLabel>Tags</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {(meta?.tags ?? []).length === 0 ? (
                <div className="px-2 py-2 text-xs text-muted-foreground">No tags yet</div>
              ) : (
                meta!.tags.map(({ name, count }) => (
                  <DropdownMenuCheckboxItem
                    key={name}
                    checked={selectedTags.includes(name)}
                    onCheckedChange={() => toggleTag(name)}
                  >
                    <span className="flex w-full items-center justify-between">
                      <span>#{name}</span>
                      <span className="text-xs text-muted-foreground">{count}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Favorites toggle */}
          <Button
            variant={favoritesOnly ? "default" : "outline"}
            size="sm"
            onClick={() => setFavoritesOnly(!favoritesOnly)}
            aria-label="Favorites only"
            aria-pressed={favoritesOnly}
            className="h-9 shrink-0 gap-1.5 px-2.5 sm:px-3"
          >
            <Star
              className="h-3.5 w-3.5"
              fill={favoritesOnly ? "currentColor" : "none"}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Favorites</span>
          </Button>

          {/* Sort */}
          <Select value={sortOrder} onValueChange={(v) => setSortOrder(v as SortOrder)}>
            <SelectTrigger
              aria-label="Sort snippets"
              className="h-9 min-w-0 flex-1 bg-card text-xs sm:w-[155px] sm:flex-none"
            >
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Grid / List Toggle (hidden on phones where grid and list are identical single-column) */}
          <div className="hidden rounded-lg border border-border bg-card p-0.5 sm:inline-flex">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`rounded-md p-1.5 transition-colors ${
                viewMode === "grid"
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              aria-label="Grid view"
              title="Grid view (G)"
            >
              <Grid3X3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`rounded-md p-1.5 transition-colors ${
                viewMode === "list"
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              aria-label="List view"
              title="List view (L)"
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Active filter pills */}
      <FilterBadges
        searchTerm={searchTerm}
        languages={selectedLanguages}
        tags={selectedTags}
        favoritesOnly={favoritesOnly}
        onClearSearch={() => setSearchTerm("")}
        onRemoveLanguage={toggleLanguage}
        onRemoveTag={toggleTag}
        onRemoveFavorites={() => setFavoritesOnly(false)}
        onClearAll={clearAllFilters}
        className="mb-5"
      />

      {grouped ? (
        <div className="space-y-8">
          {(
            [
              ["private", "Private", "Only you", Lock, privateSnippets, privateTotal],
              ["public", "Public", "Visible to everyone", Globe, publicSnippets, publicTotal],
            ] as const
          ).map(([id, label, hint, Icon, list, total]) => (
            <section key={id} aria-labelledby={`group-${id}`}>
              <div className="mb-3 flex items-center gap-2 border-b border-border pb-2">
                <Icon
                  className={
                    id === "public"
                      ? "h-4 w-4 text-emerald-700 dark:text-emerald-400"
                      : "h-4 w-4 text-muted-foreground"
                  }
                  aria-hidden="true"
                />
                <h2 id={`group-${id}`} className="text-sm font-semibold text-foreground">
                  {label}
                </h2>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                  {hasActiveFilters && total !== undefined ? `${list.length} of ${total}` : list.length}
                </span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </div>
              <SnippetGrid snippets={list} isLoading={false} error={null} viewMode={viewMode} />
            </section>
          ))}
        </div>
      ) : (
        <SnippetGrid
          snippets={sortedSnippets}
          isLoading={isLoading || (isPlaceholderData && sortedSnippets.length === 0)}
          error={error}
          viewMode={viewMode}
          emptyState={emptyState}
        />
      )}
    </Layout>
  );
}
