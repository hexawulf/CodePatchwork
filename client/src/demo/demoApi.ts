import {
  DEMO_COLLECTIONS,
  DEMO_COMMENTS,
  DEMO_COMMUNITY_SNIPPETS,
  DEMO_ITEMS,
  DEMO_SNIPPETS,
  type DemoSnippet,
} from "./fixtures";
import { DEMO_READ_ONLY_MESSAGE } from "./demoMode";

/**
 * In-browser stand-in for the HTTP API, used only by the signed-out /demo workspace.
 * It answers the read endpoints the library UI uses from synthetic fixtures and refuses every
 * write. It never touches the network, so the demo cannot reach or change real data.
 */

export { DEMO_READ_ONLY_MESSAGE };
export class DemoReadOnlyError extends Error {
  constructor() {
    super(DEMO_READ_ONLY_MESSAGE);
    this.name = "DemoReadOnlyError";
  }
}

const byNewest = (a: DemoSnippet, b: DemoSnippet) =>
  new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();

function filterSnippets(source: DemoSnippet[], params: URLSearchParams): DemoSnippet[] {
  const search = (params.get("search") ?? "").toLowerCase();
  const languages = params.getAll("language");
  const tags = params.getAll("tag");
  const favorites = params.get("favorites") === "true";
  const visibility = params.get("visibility");

  return source.filter((s) => {
    if (search) {
      const haystack = `${s.title}\n${s.description ?? ""}\n${s.code}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    if (languages.length > 0 && !languages.includes(s.language)) return false;
    if (tags.length > 0 && !(s.tags ?? []).some((t) => tags.includes(t))) return false;
    if (favorites && !s.isFavorite) return false;
    if (visibility === "public" && !s.isPublic) return false;
    if (visibility === "private" && s.isPublic) return false;
    return true;
  }).sort(byNewest);
}

function countBy(values: string[]): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function snippetsInCollection(collectionId: number): DemoSnippet[] {
  const ids = new Set(DEMO_ITEMS.filter((i) => i.collectionId === collectionId).map((i) => i.snippetId));
  return DEMO_SNIPPETS.filter((s) => ids.has(s.id)).sort(byNewest);
}

function notFound(): never {
  throw new Error("Not found");
}

function read(pathname: string, params: URLSearchParams): unknown {
  if (pathname === "/api/snippets") return filterSnippets(DEMO_SNIPPETS, params);

  if (pathname === "/api/public/snippets") {
    const galleryPool = [
      ...DEMO_SNIPPETS.filter((s) => s.isPublic).map((s) => ({ ...s, isOwner: true })),
      ...DEMO_COMMUNITY_SNIPPETS,
    ];
    const galleryParams = new URLSearchParams(params);
    galleryParams.delete("visibility");
    galleryParams.delete("favorites");
    return filterSnippets(galleryPool, galleryParams);
  }

  let match = pathname.match(/^\/api\/public\/snippets\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    const found = [...DEMO_SNIPPETS, ...DEMO_COMMUNITY_SNIPPETS].find(
      (s) => s.id === id && s.isPublic,
    );
    return found ?? notFound();
  }

  if (pathname === "/api/snippets/export") {
    return DEMO_SNIPPETS.slice()
      .sort(byNewest)
      .map((s) => ({
        title: s.title,
        description: s.description,
        code: s.code,
        language: s.language,
        tags: s.tags ?? [],
        isFavorite: s.isFavorite === true,
        isPublic: s.isPublic === true,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      }));
  }

  if (pathname === "/api/meta") {
    const visibility = params.get("visibility");
    const facetRows =
      visibility === "public"
        ? DEMO_SNIPPETS.filter((s) => s.isPublic)
        : visibility === "private"
          ? DEMO_SNIPPETS.filter((s) => !s.isPublic)
          : DEMO_SNIPPETS;
    return {
      languages: countBy(facetRows.map((s) => s.language)),
      tags: countBy(facetRows.flatMap((s) => s.tags ?? [])),
      counts: {
        total: DEMO_SNIPPETS.length,
        favorites: DEMO_SNIPPETS.filter((s) => s.isFavorite).length,
        public: DEMO_SNIPPETS.filter((s) => s.isPublic).length,
        collections: DEMO_COLLECTIONS.length,
      },
    };
  }

  if (pathname === "/api/languages") return Array.from(new Set(DEMO_SNIPPETS.map((s) => s.language))).sort();
  if (pathname === "/api/tags") return Array.from(new Set(DEMO_SNIPPETS.flatMap((s) => s.tags ?? []))).sort();

  if (pathname === "/api/collections") {
    return DEMO_COLLECTIONS.map((c) => ({ ...c, snippetCount: snippetsInCollection(c.id).length }));
  }

  match = pathname.match(/^\/api\/collections\/(\d+)$/);
  if (match) {
    const collection = DEMO_COLLECTIONS.find((c) => c.id === Number(match![1]));
    return collection ?? notFound();
  }

  match = pathname.match(/^\/api\/collections\/(\d+)\/snippets$/);
  if (match) {
    if (!DEMO_COLLECTIONS.some((c) => c.id === Number(match![1]))) notFound();
    return snippetsInCollection(Number(match[1]));
  }

  match = pathname.match(/^\/api\/snippets\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    return (
      DEMO_SNIPPETS.find((s) => s.id === id) ??
      DEMO_COMMUNITY_SNIPPETS.find((s) => s.id === id) ??
      notFound()
    );
  }

  match = pathname.match(/^\/api\/snippets\/(\d+)\/collections$/);
  if (match) {
    const id = Number(match[1]);
    return { collectionIds: DEMO_ITEMS.filter((i) => i.snippetId === id).map((i) => i.collectionId) };
  }

  match = pathname.match(/^\/api\/snippets\/(\d+)\/comments$/);
  if (match) {
    const id = Number(match[1]);
    return DEMO_COMMENTS.filter((c) => c.snippetId === id);
  }

  return notFound();
}

/** Same call shape as the real `apiRequest`, minus the options. */
export async function demoRequest(method: string, url: string, _body?: unknown): Promise<unknown> {
  if (method.toUpperCase() !== "GET") throw new DemoReadOnlyError();
  const parsed = new URL(url, "http://demo.invalid");
  // Copy so callers (optimistic cache patches, sorting) cannot change the fixtures.
  return structuredClone(read(parsed.pathname, parsed.searchParams));
}
