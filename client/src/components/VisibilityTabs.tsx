import { Link } from "wouter";
import { Globe, Layers, Lock } from "lucide-react";
import type { LibraryMeta } from "@shared/schema";
import type { VisibilityFilter } from "@/hooks/useSnippets";
import { libraryHref } from "@/hooks/useLibraryView";
import { cn } from "@/lib/utils";

const TABS = [
  { value: "all", label: "All", icon: Layers },
  { value: "private", label: "Private", icon: Lock },
  { value: "public", label: "Public", icon: Globe },
] as const;

export default function VisibilityTabs({
  active,
  favoritesOnly,
  counts,
}: {
  active: VisibilityFilter;
  favoritesOnly: boolean;
  counts?: LibraryMeta["counts"];
}) {
  const count = {
    all: counts?.total,
    private: counts ? counts.total - counts.public : undefined,
    public: counts?.public,
  };

  return (
    <nav
      aria-label="Snippet visibility"
      className="grid w-full grid-cols-3 gap-1 rounded-lg border border-border bg-muted p-1 sm:inline-flex sm:w-auto"
    >
      {TABS.map(({ value, label, icon: Icon }) => {
        const isActive = active === value;
        return (
          <Link
            key={value}
            href={libraryHref(value, favoritesOnly)}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "inline-flex h-9 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background sm:gap-1.5 sm:px-3 sm:text-sm",
              isActive
                ? "bg-card text-foreground shadow-sm dark:bg-accent dark:text-accent-foreground dark:ring-1 dark:ring-primary/30"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
            <span
              className={cn(
                "text-xs tabular-nums",
                isActive ? "text-primary dark:text-accent-foreground" : "text-muted-foreground",
              )}
            >
              {count[value] ?? "\u2013"}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
