import { describe, expect, it } from "vitest";
import { DEMO_READ_ONLY_MESSAGE, DemoReadOnlyError, demoRequest } from "../demoApi";
import { DEMO_COLLECTIONS, DEMO_COMMENTS, DEMO_ITEMS, DEMO_SNIPPETS } from "../fixtures";

type Snip = {
  id: number;
  title: string;
  language: string;
  tags: string[] | null;
  isFavorite: boolean;
  isPublic: boolean;
  isOwner: boolean;
  shareId: string | null;
  updatedAt: string;
  userId?: string;
};

const list = async (query = "") => (await demoRequest("GET", `/api/snippets${query}`)) as Snip[];

describe("demo fixtures", () => {
  it("are synthetic: unique ids, no contact data, no share links", () => {
    const ids = DEMO_SNIPPETS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DEMO_SNIPPETS.length).toBeGreaterThanOrEqual(10);
    const text = JSON.stringify({ DEMO_SNIPPETS, DEMO_COLLECTIONS, DEMO_COMMENTS });
    expect(text).not.toMatch(/@[a-z0-9-]+\./i);
    expect(text).not.toMatch(/https?:\/\/(?!example\.com)/i);
    for (const s of DEMO_SNIPPETS) {
      expect(s.shareId).toBeNull();
      expect(s.isOwner).toBe(false);
    }
  });

  it("only link collections and comments to existing snippets", () => {
    const snippetIds = new Set(DEMO_SNIPPETS.map((s) => s.id));
    const collectionIds = new Set(DEMO_COLLECTIONS.map((c) => c.id));
    for (const item of DEMO_ITEMS) {
      expect(snippetIds.has(item.snippetId)).toBe(true);
      expect(collectionIds.has(item.collectionId)).toBe(true);
    }
    for (const c of DEMO_COMMENTS) expect(snippetIds.has(c.snippetId)).toBe(true);
  });
});

describe("demo API reads", () => {
  it("lists snippets newest first without owner ids and marks none as owned", async () => {
    const snippets = await list();
    expect(snippets.length).toBe(DEMO_SNIPPETS.length);
    for (const s of snippets) {
      expect(s).not.toHaveProperty("userId");
      expect(s.isOwner).toBe(false);
    }
    const times = snippets.map((s) => new Date(s.updatedAt).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("filters by search over title, description and code, ignoring case and treating % literally", async () => {
    const some = DEMO_SNIPPETS[0];
    expect((await list(`?search=${encodeURIComponent(some.title.toUpperCase())}`)).map((s) => s.id)).toContain(some.id);
    expect(await list("?search=%25")).toEqual([]);
    expect(await list("?search=zzzz-no-such-text")).toEqual([]);
  });

  it("filters by several languages, any of several tags, favorites and visibility", async () => {
    const languages = [...new Set(DEMO_SNIPPETS.map((s) => s.language))].slice(0, 2);
    const byLanguage = await list(`?${languages.map((l) => `language=${l}`).join("&")}`);
    expect(byLanguage.length).toBeGreaterThan(0);
    for (const s of byLanguage) expect(languages).toContain(s.language);

    const tags = [...new Set(DEMO_SNIPPETS.flatMap((s) => s.tags ?? []))].slice(0, 2);
    const byTag = await list(`?${tags.map((t) => `tag=${t}`).join("&")}`);
    expect(byTag.length).toBeGreaterThan(0);
    for (const s of byTag) expect(s.tags?.some((t) => tags.includes(t))).toBe(true);

    const favorites = await list("?favorites=true");
    expect(favorites.length).toBeGreaterThan(0);
    for (const s of favorites) expect(s.isFavorite).toBe(true);

    const pub = await list("?visibility=public");
    const priv = await list("?visibility=private");
    expect(pub.length).toBeGreaterThan(0);
    expect(priv.length).toBeGreaterThan(0);
    expect(pub.length + priv.length).toBe(DEMO_SNIPPETS.length);
  });

  it("reports meta counts that match the list", async () => {
    const meta = (await demoRequest("GET", "/api/meta")) as {
      languages: { name: string; count: number }[];
      tags: { name: string; count: number }[];
      counts: { total: number; favorites: number; public: number; collections: number };
    };
    const snippets = await list();
    expect(meta.counts.total).toBe(snippets.length);
    expect(meta.counts.favorites).toBe(snippets.filter((s) => s.isFavorite).length);
    expect(meta.counts.public).toBe(snippets.filter((s) => s.isPublic).length);
    expect(meta.counts.collections).toBe(DEMO_COLLECTIONS.length);
    expect(meta.languages.reduce((n, l) => n + l.count, 0)).toBe(snippets.length);
  });

  it("WP6: scopes /api/meta facets by visibility while keeping full counts and serves 3 community snippets only in /api/public/snippets", async () => {
    const allMeta = (await demoRequest("GET", "/api/meta")) as {
      languages: { name: string; count: number }[];
      tags: { name: string; count: number }[];
      counts: { total: number; favorites: number; public: number; collections: number };
    };
    const privMeta = (await demoRequest("GET", "/api/meta?visibility=private")) as typeof allMeta;
    const pubMeta = (await demoRequest("GET", "/api/meta?visibility=public")) as typeof allMeta;

    expect(privMeta.counts).toEqual(allMeta.counts);
    expect(pubMeta.counts).toEqual(allMeta.counts);
    expect(privMeta.languages.reduce((n, l) => n + l.count, 0)).toBe(
      allMeta.counts.total - allMeta.counts.public,
    );
    expect(pubMeta.languages.reduce((n, l) => n + l.count, 0)).toBe(allMeta.counts.public);

    const mine = await list();
    const mineIds = new Set(mine.map((s) => s.id));
    const gallery = (await demoRequest("GET", "/api/public/snippets")) as Snip[];
    const othersOnly = gallery.filter((s) => !mineIds.has(s.id));
    expect(othersOnly).toHaveLength(3);
    for (const s of othersOnly) {
      expect(s.isPublic).toBe(true);
      expect(s.isOwner).toBe(false);
      expect(s.shareId).toBeNull();
    }
  });

  it("serves collections with counts, their snippets, and snippet membership", async () => {
    const collections = (await demoRequest("GET", "/api/collections")) as { id: number; snippetCount: number }[];
    expect(collections.length).toBe(DEMO_COLLECTIONS.length);
    for (const c of collections) {
      const inside = (await demoRequest("GET", `/api/collections/${c.id}/snippets`)) as Snip[];
      expect(inside.length).toBe(c.snippetCount);
      const one = (await demoRequest("GET", `/api/collections/${c.id}`)) as { id: number };
      expect(one.id).toBe(c.id);
      for (const s of inside) {
        const membership = (await demoRequest("GET", `/api/snippets/${s.id}/collections`)) as {
          collectionIds: number[];
        };
        expect(membership.collectionIds).toContain(c.id);
      }
    }
  });

  it("serves comments with author names only", async () => {
    const withComments = DEMO_COMMENTS[0].snippetId;
    const comments = (await demoRequest("GET", `/api/snippets/${withComments}/comments`)) as Record<string, unknown>[];
    expect(comments.length).toBeGreaterThan(0);
    for (const c of comments) {
      expect(c).not.toHaveProperty("userId");
      expect(typeof c.authorName).toBe("string");
    }
    expect(await demoRequest("GET", "/api/snippets/999999/comments")).toEqual([]);
  });

  it("exports the library in the real export shape", async () => {
    const exported = (await demoRequest("GET", "/api/snippets/export")) as Record<string, unknown>[];
    expect(exported.length).toBe(DEMO_SNIPPETS.length);
    expect(Object.keys(exported[0]).sort()).toEqual(
      ["code", "createdAt", "description", "isFavorite", "isPublic", "language", "tags", "title", "updatedAt"],
    );
  });

  it("returns copies so a caller cannot change the fixtures", async () => {
    const first = await list();
    first[0].title = "changed";
    first.length = 0;
    const second = await list();
    expect(second.length).toBe(DEMO_SNIPPETS.length);
    expect(second[0].title).not.toBe("changed");
  });

  it("answers unknown paths and ids with an error", async () => {
    await expect(demoRequest("GET", "/api/nope")).rejects.toThrow(/not found/i);
    await expect(demoRequest("GET", "/api/snippets/999999")).rejects.toThrow(/not found/i);
  });
});

describe("demo API writes", () => {
  const writes: [string, string][] = [
    ["POST", "/api/snippets"],
    ["PUT", "/api/snippets/1"],
    ["DELETE", "/api/snippets/1"],
    ["POST", "/api/snippets/1/favorite"],
    ["POST", "/api/snippets/1/publish"],
    ["POST", "/api/snippets/1/share"],
    ["POST", "/api/snippets/import"],
    ["POST", "/api/collections"],
    ["PUT", "/api/collections/1"],
    ["DELETE", "/api/collections/1"],
    ["POST", "/api/collections/1/snippets/1"],
    ["DELETE", "/api/collections/1/snippets/1"],
    ["POST", "/api/snippets/1/comments"],
    ["PUT", "/api/comments/1"],
    ["DELETE", "/api/comments/1"],
  ];

  it.each(writes)("rejects %s %s as read-only and changes nothing", async (method, url) => {
    await expect(demoRequest(method, url, { title: "x" })).rejects.toBeInstanceOf(DemoReadOnlyError);
    await expect(demoRequest(method, url)).rejects.toThrow(DEMO_READ_ONLY_MESSAGE);
    expect((await list()).length).toBe(DEMO_SNIPPETS.length);
  });

  it("rejects an unknown method the same way", async () => {
    await expect(demoRequest("PATCH", "/api/snippets/1", {})).rejects.toBeInstanceOf(DemoReadOnlyError);
  });
});
