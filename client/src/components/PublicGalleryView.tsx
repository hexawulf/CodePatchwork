import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Globe, Search } from "lucide-react";
import SnippetGrid from "@/components/SnippetGrid";
import FilterBadges from "@/components/FilterBadges";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SnippetView as Snippet } from "@shared/types";

const ALL_ITEMS_VALUE = "_ALL_";
/** Tags offered in the filter, most used first: every option is an element in the page. */
const MAX_TAG_OPTIONS = 500;

interface PublicGalleryViewProps {
  mode: "signed-out" | "explore";
  externalSearch?: string;
  onClearExternalSearch?: () => void;
  onSaveCopy?: (snippet: Snippet) => void;
}

export default function PublicGalleryView({
  mode,
  externalSearch = "",
  onClearExternalSearch,
  onSaveCopy,
}: PublicGalleryViewProps) {
  const isExplore = mode === "explore";
  const [localSearch, setLocalSearch] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState(ALL_ITEMS_VALUE);
  const [selectedTag, setSelectedTag] = useState(ALL_ITEMS_VALUE);
  const [hideMine, setHideMine] = useState(false);

  const searchTerm = isExplore ? externalSearch : localSearch;

  const { data: allSnippets = [], isLoading, error } = useQuery<Snippet[]>({
    queryKey: ["/api/public/snippets"],
    retry: 1,
  });

  const { availableLanguages, availableTags } = useMemo(() => {
    const langs = new Set<string>();
    const tagCounts = new Map<string, number>();
    for (const snippet of allSnippets) {
      if (snippet.language?.trim()) langs.add(snippet.language);
      snippet.tags?.forEach((t) => t?.trim() && tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1));
    }
    const tags = new Set(
      Array.from(tagCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_TAG_OPTIONS)
        .map(([tag]) => tag),
    );
    // A tag picked on a card stays selectable even when it is a rare one.
    if (selectedTag !== ALL_ITEMS_VALUE) tags.add(selectedTag);
    return {
      availableLanguages: [ALL_ITEMS_VALUE, ...Array.from(langs).sort()],
      availableTags: [ALL_ITEMS_VALUE, ...Array.from(tags).sort()],
    };
  }, [allSnippets, selectedTag]);

  const filteredSnippets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allSnippets.filter((snippet) => {
      if (isExplore && hideMine && snippet.isOwner) return false;
      if (q) {
        const matchTitle = snippet.title.toLowerCase().includes(q);
        const matchDesc = snippet.description?.toLowerCase().includes(q) ?? false;
        const matchCode = snippet.code.toLowerCase().includes(q);
        if (!matchTitle && !matchDesc && !matchCode) return false;
      }
      if (selectedLanguage !== ALL_ITEMS_VALUE && snippet.language !== selectedLanguage) {
        return false;
      }
      if (selectedTag !== ALL_ITEMS_VALUE && !snippet.tags?.includes(selectedTag)) {
        return false;
      }
      return true;
    });
  }, [allSnippets, isExplore, hideMine, searchTerm, selectedLanguage, selectedTag]);

  const clearFilters = () => {
    if (isExplore) {
      onClearExternalSearch?.();
    } else {
      setLocalSearch("");
    }
    setSelectedLanguage(ALL_ITEMS_VALUE);
    setSelectedTag(ALL_ITEMS_VALUE);
  };

  const hasStandardFilters =
    Boolean(searchTerm.trim()) ||
    selectedLanguage !== ALL_ITEMS_VALUE ||
    selectedTag !== ALL_ITEMS_VALUE;

  const hasActiveFilters = hasStandardFilters || (isExplore && hideMine);

  const emptyState =
    isExplore && hideMine && !hasStandardFilters && allSnippets.length > 0 ? (
      <div className="rounded-xl border border-dashed border-border bg-card/60 p-12 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Globe className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="mb-1 text-base font-semibold text-foreground">
          Nobody else has published a snippet yet.
        </h3>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">
          Turn off &ldquo;Hide mine&rdquo; to see your own published snippets here.
        </p>
      </div>
    ) : undefined;

  return (
    <>
      {isExplore ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3.5 shadow-sm">
          <div className="w-full sm:w-48">
            <Select value={selectedLanguage} onValueChange={setSelectedLanguage}>
              <SelectTrigger aria-label="Filter by language">
                <SelectValue placeholder="All Languages" />
              </SelectTrigger>
              <SelectContent>
                {availableLanguages.map((lang) => (
                  <SelectItem key={lang} value={lang}>
                    {lang === ALL_ITEMS_VALUE ? "All Languages" : lang}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-full sm:w-48">
            <Select value={selectedTag} onValueChange={setSelectedTag}>
              <SelectTrigger aria-label="Filter by tag">
                <SelectValue placeholder="All Tags" />
              </SelectTrigger>
              <SelectContent>
                {availableTags.map((tag) => (
                  <SelectItem key={tag} value={tag}>
                    {tag === ALL_ITEMS_VALUE ? "All Tags" : `#${tag}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 sm:ml-auto">
            <Switch id="gallery-hide-mine" checked={hideMine} onCheckedChange={setHideMine} />
            <Label htmlFor="gallery-hide-mine" className="cursor-pointer text-sm font-medium">
              Hide mine
            </Label>
          </div>
        </div>
      ) : (
        <div className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-3.5 shadow-sm md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search public snippets..."
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Select value={selectedLanguage} onValueChange={setSelectedLanguage}>
            <SelectTrigger aria-label="Filter by language">
              <SelectValue placeholder="All Languages" />
            </SelectTrigger>
            <SelectContent>
              {availableLanguages.map((lang) => (
                <SelectItem key={lang} value={lang}>
                  {lang === ALL_ITEMS_VALUE ? "All Languages" : lang}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={selectedTag} onValueChange={setSelectedTag}>
            <SelectTrigger aria-label="Filter by tag">
              <SelectValue placeholder="All Tags" />
            </SelectTrigger>
            <SelectContent>
              {availableTags.map((tag) => (
                <SelectItem key={tag} value={tag}>
                  {tag === ALL_ITEMS_VALUE ? "All Tags" : `#${tag}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {!isLoading && !error && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <FilterBadges
            searchTerm={searchTerm}
            languages={selectedLanguage !== ALL_ITEMS_VALUE ? [selectedLanguage] : null}
            tags={selectedTag !== ALL_ITEMS_VALUE ? [selectedTag] : null}
            favoritesOnly={false}
            onClearSearch={() => (isExplore ? onClearExternalSearch?.() : setLocalSearch(""))}
            onRemoveLanguage={() => setSelectedLanguage(ALL_ITEMS_VALUE)}
            onRemoveTag={() => setSelectedTag(ALL_ITEMS_VALUE)}
            onRemoveFavorites={() => undefined}
            onClearAll={clearFilters}
          />
          <span className="ml-auto text-xs font-medium text-muted-foreground">
            {hasActiveFilters
              ? `Showing ${filteredSnippets.length} of ${allSnippets.length} public snippets`
              : `${allSnippets.length} public ${allSnippets.length === 1 ? "snippet" : "snippets"}`}
          </span>
        </div>
      )}

      <SnippetGrid
        snippets={filteredSnippets}
        isLoading={isLoading}
        error={error}
        viewMode="grid"
        isPublicView={!isExplore}
        isGalleryView={isExplore}
        emptyState={emptyState}
        onSaveCopy={onSaveCopy}
        onSelectLanguage={(lang) =>
          setSelectedLanguage((cur) => (cur === lang ? ALL_ITEMS_VALUE : lang))
        }
        onSelectTag={(tag) => setSelectedTag((cur) => (cur === tag ? ALL_ITEMS_VALUE : tag))}
      />
    </>
  );
}
