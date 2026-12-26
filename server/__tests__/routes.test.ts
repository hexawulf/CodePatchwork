import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

/**
 * Route tests against an in-memory storage fake. Firebase token verification
 * is replaced by: "token-<uid>" is a valid token for <uid>, anything else is
 * rejected.
 */
const state = vi.hoisted(() => ({
  users: new Map<string, any>(),
  snippets: new Map<number, any>(),
  collections: new Map<number, any>(),
  items: [] as { collectionId: number; snippetId: number }[],
  comments: new Map<number, any>(),
  nextId: 100,
}));

vi.mock("firebase-admin/auth", () => ({
  getAuth: () => ({
    verifyIdToken: async (token: string) => {
      if (typeof token !== "string" || !token.startsWith("token-")) {
        throw new Error("bad token");
      }
      const uid = token.slice("token-".length);
      return { uid, email: `${uid}@example.test`, name: uid, picture: null };
    },
  }),
}));

const db = vi.hoisted(() => ({ fail: false, importFail: false }));

vi.mock("../db", () => ({
  pool: {
    query: async () => {
      if (db.fail) throw new Error('connect ECONNREFUSED 127.0.0.1:5432 (password authentication failed for user "codepatchwork")');
      return { rows: [{ current_time: "2026-11-29T00:00:00Z" }] };
    },
  },
}));

vi.mock("../logger", () => ({
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

vi.mock("../storage", () => {
  const visible = (s: any, userId?: string) =>
    s.isPublic === true || (!!userId && s.userId === userId);
  const storage = {
    getUser: async (id: string) => state.users.get(id),
    upsertUser: async (u: any) => {
      const row = { ...state.users.get(u.id), ...u };
      state.users.set(u.id, row);
      return row;
    },
    getSnippets: async (f: any = {}) => {
      let list = [...state.snippets.values()].filter(
        (s) =>
          (f.userId === undefined || s.userId === f.userId) &&
          (f.isPublic === undefined || s.isPublic === f.isPublic) &&
          (!f.favorites || s.isFavorite === true),
      );
      if (f.offset) list = list.slice(f.offset);
      if (f.limit !== undefined) list = list.slice(0, f.limit);
      return list;
    },
    getSnippet: async (id: number) => state.snippets.get(id),
    createSnippet: async (s: any) => {
      if (db.importFail) throw new Error('column "userid" violates private database constraint');
      const row = { id: state.nextId++, isPublic: false, isFavorite: false, shareId: null, ...s };
      state.snippets.set(row.id, row);
      return row;
    },
    updateSnippet: async (id: number, s: any) => {
      const row = { ...state.snippets.get(id), ...s };
      state.snippets.set(id, row);
      return row;
    },
    deleteSnippet: async (id: number) => void state.snippets.delete(id),
    incrementSnippetViewCount: async () => undefined,
    toggleSnippetFavorite: async (id: number) => {
      const row = { ...state.snippets.get(id), isFavorite: !state.snippets.get(id).isFavorite };
      state.snippets.set(id, row);
      return row;
    },
    getSnippetByShareId: async (shareId: string) =>
      [...state.snippets.values()].find((s) => s.shareId === shareId),
    generateShareId: async (id: number) => {
      const shareId = `share-${id}`;
      state.snippets.set(id, { ...state.snippets.get(id), shareId });
      return shareId;
    },
    toggleSnippetPublic: async (id: number, target?: boolean) => {
      const cur = state.snippets.get(id);
      const isPublic = target ?? !cur.isPublic;
      const row = { ...cur, isPublic, shareId: isPublic && !cur.shareId ? `share-${id}` : cur.shareId };
      state.snippets.set(id, row);
      return row;
    },
    getLanguages: async (userId?: string) =>
      [...new Set([...state.snippets.values()].filter((s) => visible(s, userId)).map((s) => s.language))].sort(),
    getTags: async (userId?: string) =>
      [...new Set([...state.snippets.values()].filter((s) => visible(s, userId)).flatMap((s) => s.tags ?? []))].sort(),
    getMeta: async (userId?: string, visibility?: "private" | "public") => {
      const rows = [...state.snippets.values()].filter((s) =>
        userId ? s.userId === userId : s.isPublic === true,
      );
      const facetRows =
        userId && visibility === "public"
          ? rows.filter((r) => r.isPublic === true)
          : userId && visibility === "private"
            ? rows.filter((r) => r.isPublic !== true)
            : rows;
      const langMap = new Map<string, number>();
      const tagMap = new Map<string, number>();
      for (const r of facetRows) {
        langMap.set(r.language, (langMap.get(r.language) ?? 0) + 1);
        for (const t of r.tags ?? []) tagMap.set(t, (tagMap.get(t) ?? 0) + 1);
      }
      return {
        languages: [...langMap.entries()].map(([name, count]) => ({ name, count })),
        tags: [...tagMap.entries()].map(([name, count]) => ({ name, count })),
        counts: {
          total: rows.length,
          favorites: userId ? rows.filter((r) => r.isFavorite).length : 0,
          public: rows.filter((r) => r.isPublic === true).length,
          collections: userId ? [...state.collections.values()].filter((c) => c.userId === userId).length : 0,
        },
      };
    },
    getCollections: async (userId: string) =>
      [...state.collections.values()]
        .filter((c) => c.userId === userId)
        .map((c) => ({
          ...c,
          snippetCount: state.items.filter((i) => i.collectionId === c.id).length,
        })),
    getCollection: async (id: number) => state.collections.get(id),
    createCollection: async (c: any) => {
      const row = { id: state.nextId++, ...c };
      state.collections.set(row.id, row);
      return row;
    },
    updateCollection: async (id: number, c: any) => {
      const row = { ...state.collections.get(id), ...c };
      state.collections.set(id, row);
      return row;
    },
    deleteCollection: async (id: number) => void state.collections.delete(id),
    getCollectionSnippets: async (collectionId: number) =>
      state.items
        .filter((i) => i.collectionId === collectionId)
        .map((i) => state.snippets.get(i.snippetId))
        .filter(Boolean),
    getSnippetCollectionIds: async (snippetId: number, userId: string) =>
      state.items
        .filter((i) => i.snippetId === snippetId && state.collections.get(i.collectionId)?.userId === userId)
        .map((i) => i.collectionId),
    addSnippetToCollection: async (item: any) => {
      state.items.push(item);
      return { id: state.nextId++, ...item };
    },
    removeSnippetFromCollection: async () => undefined,
    getComment: async (id: number) => state.comments.get(id),
    getCommentsBySnippetId: async (snippetId: number) =>
      [...state.comments.values()]
        .filter((c) => c.snippetId === snippetId)
        .map(({ userId, ...c }) => ({ ...c, authorName: userId ? `name-of-${userId}` : "Anonymous" })),
    createComment: async (c: any) => {
      const row = { id: state.nextId++, ...c };
      state.comments.set(row.id, row);
      return row;
    },
    updateComment: async (id: number, patch: any) => {
      const row = { ...state.comments.get(id), ...patch };
      state.comments.set(id, row);
      return row;
    },
    deleteComment: async (id: number) => void state.comments.delete(id),
  };
  return { storage };
});

import { registerRoutes } from "../routes";
import { htmlForPath, injectShareMeta, pathnameFromOriginalUrl, setCanonical, stripStaticIntro } from "../static";

const ALICE = { Authorization: "Bearer token-alice" };
const BOB = { Authorization: "Bearer token-bob" };

async function makeApp() {
  const app = express();
  app.use(express.json());
  await registerRoutes(app);
  return app;
}

beforeEach(() => {
  state.users.clear();
  state.snippets.clear();
  state.collections.clear();
  state.comments.clear();
  state.items.length = 0;
  state.nextId = 100;
  db.fail = false;

  state.users.set("alice", { id: "alice", email: "alice@example.test", displayName: "Alice" });
  state.users.set("bob", { id: "bob", email: "bob@example.test", displayName: "Bob" });

  // 1: alice private, 2: alice public, 3: bob private
  state.snippets.set(1, { id: 1, title: "a-private", code: "secret()", language: "python", tags: ["alice-secret-tag"], userId: "alice", isPublic: false, isFavorite: true, shareId: "priv-share" });
  state.snippets.set(2, { id: 2, title: "a-public", code: "hello()", language: "go", tags: ["shared-tag"], userId: "alice", isPublic: true, isFavorite: false, shareId: "pub-share" });
  state.snippets.set(3, { id: 3, title: "b-private", code: "bob()", language: "rust", tags: ["bob-tag"], userId: "bob", isPublic: false, isFavorite: false, shareId: null });

  state.collections.set(10, { id: 10, name: "alice-col", userId: "alice" });
  state.collections.set(11, { id: 11, name: "bob-col", userId: "bob" });

  state.comments.set(50, { id: 50, snippetId: 1, userId: "alice", content: "note on private" });
  state.comments.set(51, { id: 51, snippetId: 2, userId: "bob", content: "nice" });
});

describe("POST /api/auth/user (CP-01)", () => {
  it("rejects a body with uid but no idToken and writes nothing", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/auth/user")
      .send({ uid: "alice", email: "attacker@evil.test", displayName: "Mallory" });
    expect(res.status).toBe(400);
    expect(state.users.get("alice").email).toBe("alice@example.test");
  });

  it("rejects an invalid token with 401", async () => {
    const app = await makeApp();
    const res = await request(app).post("/api/auth/user").send({ idToken: "garbage" });
    expect(res.status).toBe(401);
  });

  it("builds the user from the verified token and ignores extra fields", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/auth/user")
      .send({ idToken: "token-carol", uid: "alice", email: "attacker@evil.test" });
    expect(res.status).toBe(201);
    expect(res.body.id).toBe("carol");
    expect(res.body.email).toBe("carol@example.test");
    expect(res.body).not.toHaveProperty("createdAt");
    expect(res.body).not.toHaveProperty("updatedAt");
    expect(res.body.displayName).toBe("carol");
    expect(state.users.get("alice").email).toBe("alice@example.test");
  });

  it("rejects a non-string idToken", async () => {
    const app = await makeApp();
    const res = await request(app).post("/api/auth/user").send({ idToken: { a: 1 } });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/auth/me", () => {
  it("returns the caller's profile without unused timestamps", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/auth/me").set(ALICE);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("alice");
    expect(res.body.email).toBe("alice@example.test");
    expect(res.body.displayName).toBe("Alice");
    expect(res.body).not.toHaveProperty("createdAt");
    expect(res.body).not.toHaveProperty("updatedAt");
  });
});

describe("collections and private snippets (CP-02)", () => {
  it("refuses to add another user's private snippet to my collection", async () => {
    const app = await makeApp();
    const res = await request(app).post("/api/collections/11/snippets/1").set(BOB);
    expect(res.status).toBe(404);
    expect(state.items).toHaveLength(0);
  });

  it("allows adding my own private snippet and someone's public snippet", async () => {
    const app = await makeApp();
    expect((await request(app).post("/api/collections/11/snippets/3").set(BOB)).status).toBe(201);
    expect((await request(app).post("/api/collections/11/snippets/2").set(BOB)).status).toBe(201);
  });

  it("never lists a private snippet of another user, even if an item row exists", async () => {
    state.items.push({ collectionId: 11, snippetId: 1 }, { collectionId: 11, snippetId: 2 }, { collectionId: 11, snippetId: 3 });
    const app = await makeApp();
    const res = await request(app).get("/api/collections/11/snippets").set(BOB);
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.id).sort()).toEqual([2, 3]);
  });

  it("refuses access to someone else's collection", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/collections/10/snippets").set(BOB)).status).toBe(403);
    expect((await request(app).post("/api/collections/10/snippets/3").set(BOB)).status).toBe(403);
  });

  it("PUT /api/collections/:id ignores spoofed userId and enforces ownership", async () => {
    const app = await makeApp();
    const ok = await request(app)
      .put("/api/collections/10")
      .set(ALICE)
      .send({ name: "renamed", description: "desc", userId: "bob" });
    expect(ok.status).toBe(200);
    expect(ok.body).not.toHaveProperty("userId");
    expect(state.collections.get(10)).toMatchObject({ name: "renamed", userId: "alice" });

    const denied = await request(app)
      .put("/api/collections/10")
      .set(BOB)
      .send({ name: "hijack" });
    expect(denied.status).toBe(403);
  });

  it("DELETE /api/collections/:id enforces ownership", async () => {
    const app = await makeApp();
    expect((await request(app).delete("/api/collections/10").set(BOB)).status).toBe(403);
    expect((await request(app).delete("/api/collections/10").set(ALICE)).status).toBe(204);
    expect(state.collections.has(10)).toBe(false);
  });

  it("collection responses omit the owner's Firebase UID", async () => {
    const app = await makeApp();
    const list = await request(app).get("/api/collections").set(ALICE);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).not.toHaveProperty("userId");

    const detail = await request(app).get("/api/collections/10").set(ALICE);
    expect(detail.status).toBe(200);
    expect(detail.body).not.toHaveProperty("userId");

    const created = await request(app).post("/api/collections").set(ALICE).send({ name: "new" });
    expect(created.status).toBe(201);
    expect(created.body).not.toHaveProperty("userId");
  });

  it("GET /api/snippets/:id/collections returns caller membership and hides private snippets", async () => {
    state.items.push({ collectionId: 10, snippetId: 1 }, { collectionId: 11, snippetId: 2 });
    const app = await makeApp();
    const own = await request(app).get("/api/snippets/1/collections").set(ALICE);
    expect(own.status).toBe(200);
    expect(own.body).toEqual({ collectionIds: [10] });

    const forbidden = await request(app).get("/api/snippets/1/collections").set(BOB);
    expect(forbidden.status).toBe(404);
  });
});

describe("comments (CP-03)", () => {
  it("hides comments on a private snippet from anonymous callers and other users", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/snippets/1/comments")).status).toBe(404);
    expect((await request(app).get("/api/snippets/1/comments").set(BOB)).status).toBe(404);
  });

  it("shows them to the owner, and public snippets' comments to anyone", async () => {
    const app = await makeApp();
    const own = await request(app).get("/api/snippets/1/comments").set(ALICE);
    expect(own.status).toBe(200);
    expect(own.body).toHaveLength(1);
    const pub = await request(app).get("/api/snippets/2/comments");
    expect(pub.status).toBe(200);
    expect(pub.body).toHaveLength(1);
    expect(pub.body[0]).not.toHaveProperty("userId");
    expect(pub.body[0].authorName).toBe("name-of-bob");
  });

  it("refuses a comment on another user's private snippet", async () => {
    const app = await makeApp();
    const res = await request(app).post("/api/snippets/1/comments").set(BOB).send({ content: "hi" });
    expect(res.status).toBe(404);
    expect(state.comments.size).toBe(2);
  });

  it("creates a comment on a public snippet as the caller, ignoring a spoofed userId", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/snippets/2/comments")
      .set(BOB)
      .send({ content: "hello", userId: "alice", snippetId: 1 });
    expect(res.status).toBe(201);
    expect(res.body).not.toHaveProperty("userId");
    expect(res.body.authorName).toBe("Bob");
    expect(state.comments.get(res.body.id).userId).toBe("bob");
    expect(res.body.snippetId).toBe(2);
  });

  it("update changes only the content", async () => {
    const app = await makeApp();
    const res = await request(app)
      .put("/api/comments/51")
      .set(BOB)
      .send({ content: "edited", snippetId: 1, userId: "alice" });
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("userId");
    expect(res.body.authorName).toBe("Bob");
    expect(state.comments.get(51)).toMatchObject({ content: "edited", snippetId: 2, userId: "bob" });
  });

  it("update rejects an empty body and other users", async () => {
    const app = await makeApp();
    expect((await request(app).put("/api/comments/51").set(BOB).send({ snippetId: 1 })).status).toBe(400);
    expect((await request(app).put("/api/comments/51").set(ALICE).send({ content: "x" })).status).toBe(403);
  });

  it("delete enforces comment ownership", async () => {
    const app = await makeApp();
    expect((await request(app).delete("/api/comments/51").set(ALICE)).status).toBe(403);
    expect((await request(app).delete("/api/comments/51").set(BOB)).status).toBe(204);
    expect(state.comments.has(51)).toBe(false);
  });
});

describe("GET /api/snippets/export (CP-04)", () => {
  it("returns only the caller's snippets, without ids or owner", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/snippets/export").set(ALICE);
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.title).sort()).toEqual(["a-private", "a-public"]);
    expect(res.body[0]).not.toHaveProperty("id");
    expect(res.body[0]).not.toHaveProperty("userId");
  });

  it("needs authentication", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/snippets/export")).status).toBe(401);
  });
});

describe("snippet CRUD, import, favorite, share, raw, meta, and visibility", () => {
  it("create and import keep isPublic (CP-05, route level)", async () => {
    const app = await makeApp();
    const created = await request(app)
      .post("/api/snippets")
      .set(ALICE)
      .send({ title: "t", code: "c", isPublic: true });
    expect(created.status).toBe(201);
    expect(created.body.isPublic).toBe(true);
    expect(created.body.language).toBe("text");
  });

  it("rejects empty or non-string title/code on POST /api/snippets", async () => {
    const app = await makeApp();
    expect((await request(app).post("/api/snippets").set(ALICE).send({ title: "   ", code: "x" })).status).toBe(400);
    expect((await request(app).post("/api/snippets").set(ALICE).send({ title: 123, code: "x" })).status).toBe(400);
    expect((await request(app).post("/api/snippets").set(ALICE).send({ title: "ok" })).status).toBe(400);
  });

  it("PUT /api/snippets/:id ignores spoofed userId", async () => {
    const app = await makeApp();
    const res = await request(app)
      .put("/api/snippets/1")
      .set(ALICE)
      .send({ title: "updated", code: "ok()", language: "python", userId: "bob" });
    expect(res.status).toBe(200);
    expect(state.snippets.get(1)).toMatchObject({ title: "updated", userId: "alice" });
  });

  it("POST /api/snippets/import validates array input and reports partial failures", async () => {
    const app = await makeApp();
    expect((await request(app).post("/api/snippets/import").set(ALICE).send({ snippets: "bad" })).status).toBe(400);

    const tooMany = await request(app)
      .post("/api/snippets/import")
      .set(ALICE)
      .send({ snippets: Array.from({ length: 101 }, (_, i) => ({ title: `snippet-${i}`, code: "x" })) });
    expect(tooMany.status).toBe(413);
    expect(state.snippets.size).toBe(3);

    const res = await request(app)
      .post("/api/snippets/import")
      .set(ALICE)
      .send({
        snippets: [
          { title: "ok-1", code: "console.log(1)", language: "javascript", isPublic: true },
          { title: "missing-code" },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.success).toHaveLength(1);
    expect(res.body.failed).toHaveLength(1);
  });

  it("does not return database error text from a failed snippet import", async () => {
    const app = await makeApp();
    db.importFail = true;
    try {
      const res = await request(app)
        .post("/api/snippets/import")
        .set(ALICE)
        .send({ snippets: [{ title: "fails", code: "x" }] });
      expect(res.status).toBe(201);
      expect(res.body.failed[0].reason).toBe("Failed to save snippet");
      expect(JSON.stringify(res.body)).not.toContain("private database constraint");
    } finally {
      db.importFail = false;
    }
  });

  it("supports visibility and pagination filters on GET /api/snippets", async () => {
    const app = await makeApp();
    const pub = await request(app).get("/api/snippets?visibility=public").set(ALICE);
    expect(pub.status).toBe(200);
    expect(pub.body.map((s: any) => s.id)).toEqual([2]);

    const priv = await request(app).get("/api/snippets?visibility=private").set(ALICE);
    expect(priv.status).toBe(200);
    expect(priv.body.map((s: any) => s.id)).toEqual([1]);

    const paged = await request(app).get("/api/snippets?limit=1&offset=1").set(ALICE);
    expect(paged.status).toBe(200);
    expect(paged.body).toHaveLength(1);
  });

  it("favorite, share, and publish enforce ownership and work for owner", async () => {
    const app = await makeApp();
    expect((await request(app).post("/api/snippets/1/favorite").set(BOB)).status).toBe(403);
    const fav = await request(app).post("/api/snippets/1/favorite").set(ALICE);
    expect(fav.status).toBe(200);
    expect(fav.body.isFavorite).toBe(false);

    expect((await request(app).post("/api/snippets/3/share").set(ALICE)).status).toBe(403);
    const shared = await request(app).post("/api/snippets/3/share").set(BOB);
    expect(shared.status).toBe(200);
    expect(shared.body.shareId).toBe("share-3");

    expect((await request(app).post("/api/snippets/1/publish").set(BOB)).status).toBe(403);
    const pub = await request(app).post("/api/snippets/1/publish").set(ALICE);
    expect(pub.status).toBe(200);
    expect(pub.body.isPublic).toBe(true);
  });

  it("publish with isPublic sets that visibility however often it is sent, and rejects other types", async () => {
    const app = await makeApp();
    for (const isPublic of [false, false, true, true, false]) {
      const res = await request(app).post("/api/snippets/1/publish").set(ALICE).send({ isPublic });
      expect(res.status).toBe(200);
      expect(res.body.isPublic).toBe(isPublic);
    }
    expect((await request(app).post("/api/snippets/1/publish").set(ALICE).send({ isPublic: "yes" })).status).toBe(400);
    expect((await request(app).post("/api/snippets/1/publish").set(BOB).send({ isPublic: true })).status).toBe(403);
    expect(state.snippets.get(1).isPublic).toBe(false);
  });

  it("GET /api/shared/:shareId and /raw enforce visibility and return text/plain", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/shared/pub-share")).status).toBe(200);
    expect((await request(app).get("/api/shared/priv-share")).status).toBe(403);
    expect((await request(app).get("/api/shared/nope")).status).toBe(404);

    const raw = await request(app).get("/api/shared/pub-share/raw");
    expect(raw.status).toBe(200);
    expect(raw.headers["content-type"]).toContain("text/plain");
    expect(raw.headers["content-disposition"]).toContain('filename="a-public.go"');
    expect(raw.text).toBe("hello()");

    expect((await request(app).get("/api/shared/priv-share/raw")).status).toBe(403);
    expect((await request(app).get("/api/shared/nope/raw")).status).toBe(404);
  });

  it("GET /api/meta returns scoped counts for anonymous and signed-in users", async () => {
    const app = await makeApp();
    const anon = await request(app).get("/api/meta");
    expect(anon.status).toBe(200);
    expect(anon.body.counts).toEqual({ total: 1, favorites: 0, public: 1, collections: 0 });

    const alice = await request(app).get("/api/meta").set(ALICE);
    expect(alice.status).toBe(200);
    expect(alice.body.counts).toEqual({ total: 2, favorites: 1, public: 1, collections: 1 });
  });

  it("a private snippet is 404 for others and for anonymous callers", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/snippets/1")).status).toBe(404);
    expect((await request(app).get("/api/snippets/1").set(BOB)).status).toBe(404);
    expect((await request(app).get("/api/snippets/1").set(ALICE)).status).toBe(200);
    expect((await request(app).get("/api/public/snippets/1")).status).toBe(404);
  });

  it("other users cannot edit or delete my snippet", async () => {
    const app = await makeApp();
    expect((await request(app).delete("/api/snippets/1").set(BOB)).status).toBe(403);
    expect(
      (await request(app).put("/api/snippets/1").set(BOB).send({ title: "x", code: "y", language: "js" })).status,
    ).toBe(403);
    expect(state.snippets.get(1).title).toBe("a-private");
  });
});

describe("OpenGraph meta injection", () => {
  it("escapes HTML attributes when injecting shared snippet metadata", () => {
    const html =
      '<title>Old</title><meta property="og:title" content="Old"><meta property="og:description" content="Desc">';
    const out = injectShareMeta(html, 'A "quote" & <tag>', 'Use <b>now</b>');
    expect(out).toContain("<title>A &quot;quote&quot; &amp; &lt;tag&gt; — CodePatchwork</title>");
    expect(out).toContain('og:description" content="Use &lt;b&gt;now&lt;/b&gt;"');
  });

  it("preserves regex replacement tokens like $& and $1 literally", () => {
    const html =
      '<title>Old</title><meta property="og:title" content="Old"><meta property="og:description" content="Desc">';
    const out = injectShareMeta(html, "jQuery $& $1 helper", "Price $& per $1");
    expect(out).toContain("<title>jQuery $&amp; $1 helper — CodePatchwork</title>");
    expect(out).toContain('og:description" content="Price $&amp; per $1"');
  });
});

describe("canonical link", () => {
  const shell = [
    "<head>",
    '    <meta name="description" content="CodePatchwork is a fast, keyboard-first visual code snippet library.">',
    '    <link rel="canonical" href="https://codepatchwork.com/">',
    '    <meta property="og:title" content="CodePatchwork">',
    "</head>",
  ].join("\n");

  it("keeps the homepage canonical only on /", () => {
    expect(htmlForPath(shell, "/", false)).toContain(
      '<link rel="canonical" href="https://codepatchwork.com/">',
    );
    const library = htmlForPath(shell, "/collections", false);
    expect(library).not.toContain("rel=\"canonical\"");
    expect(library).toContain('name="description"');
  });

  it("points a public shared snippet at its own URL and drops the homepage canonical", () => {
    const out = htmlForPath(injectShareMeta(shell, "Hooks $&", "A snippet"), "/shared/abc_12", true);
    expect(out).toContain('<link rel="canonical" href="https://codepatchwork.com/shared/abc_12">');
    expect(out).not.toContain('href="https://codepatchwork.com/"');
    expect(out).toContain('og:title" content="Hooks $&amp; — CodePatchwork"');
  });

  it("does not canonicalize a non-public share page to the homepage", () => {
    const out = htmlForPath(shell, "/shared/priv-share", false);
    expect(out).not.toContain("rel=\"canonical\"");
  });

  it("reads the pathname from originalUrl, including the wildcard-mount case", () => {
    expect(pathnameFromOriginalUrl("/collections?tab=1")).toBe("/collections");
    const library = htmlForPath(shell, pathnameFromOriginalUrl("/collections?tab=1"), false);
    expect(library).not.toContain("rel=\"canonical\"");

    const encoded = htmlForPath(shell, pathnameFromOriginalUrl("/shared/abc%20d"), true);
    expect(encoded).toContain('<link rel="canonical" href="https://codepatchwork.com/shared/abc%20d">');
  });

  it("points the demo workspace and its routes at themselves", () => {
    expect(htmlForPath(shell, "/demo", false)).toContain('<link rel="canonical" href="https://codepatchwork.com/demo">');
    expect(htmlForPath(shell, "/demo/", false)).toContain('<link rel="canonical" href="https://codepatchwork.com/demo">');
    expect(htmlForPath(shell, "/demo/collections", false)).toContain(
      '<link rel="canonical" href="https://codepatchwork.com/demo/collections">',
    );
    expect(htmlForPath(shell, "/demo/collections", false)).not.toContain('href="https://codepatchwork.com/"');
    expect(htmlForPath(shell, "/demonstration", false)).not.toContain("rel=\"canonical\"");
  });

  it("keeps the static intro on / only", () => {
    const withIntro = shell.replace(
      "</head>",
      "</head>\n<body><div id=\"root\">\n  <!-- static-intro:start -->\n  <h1>CodePatchwork</h1>\n  <!-- static-intro:end -->\n</div></body>",
    );
    expect(htmlForPath(withIntro, "/", false)).toContain("<h1>CodePatchwork</h1>");
    expect(htmlForPath(withIntro, "/collections", false)).not.toContain("<h1>");
    expect(htmlForPath(withIntro, "/demo", false)).not.toContain("<h1>");
    expect(stripStaticIntro(withIntro)).toContain('<div id="root">');
  });

  it("escapes a canonical href and ignores $& replacement tokens", () => {
    const out = setCanonical("<head></head>", 'https://codepatchwork.com/shared/a"b&c$&');
    expect(out).toContain(
      '<link rel="canonical" href="https://codepatchwork.com/shared/a&quot;b&amp;c$&amp;">',
    );
  });
});

describe("tags and languages (CP-06)", () => {
  it("anonymous callers see only public snippets' tags and languages", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/tags")).body).toEqual(["shared-tag"]);
    expect((await request(app).get("/api/languages")).body).toEqual(["go"]);
  });

  it("a signed-in user also sees their own, but not other users' private ones", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/tags").set(BOB)).body).toEqual(["bob-tag", "shared-tag"]);
    expect((await request(app).get("/api/languages").set(ALICE)).body).toEqual(["go", "python"]);
  });
});

describe("id and query validation (CP-08, CP-09)", () => {
  it.each(["abc", "1.5", "0", "-1", "99999999999", "${}"])("answers 400 for id %s", async (bad) => {
    const app = await makeApp();
    const res = await request(app).get(`/api/snippets/${encodeURIComponent(bad)}`);
    expect(res.status).toBe(400);
  });

  it("answers 400 for bad ids on nested routes", async () => {
    const app = await makeApp();
    expect((await request(app).get("/api/snippets/abc/comments")).status).toBe(400);
    expect((await request(app).post("/api/collections/x/snippets/1").set(BOB)).status).toBe(400);
    expect((await request(app).put("/api/comments/nope").set(BOB).send({ content: "x" })).status).toBe(400);
  });

  it("ignores object-shaped query filters instead of failing", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/public/snippets?language[a]=b&tag[x]=y");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it("unknown API paths are a JSON 404", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: "Not found" });
  });
});

describe("snippet responses never carry the owner's Firebase UID", () => {
  const noUid = (body: unknown) => {
    const list = Array.isArray(body) ? body : [body];
    for (const s of list) {
      expect(s).not.toHaveProperty("userId");
      expect(typeof (s as { isOwner: unknown }).isOwner).toBe("boolean");
    }
    expect(JSON.stringify(body)).not.toContain('"alice"');
  };

  it("public and shared endpoints say isOwner false and leak no UID", async () => {
    const app = await makeApp();
    for (const path of ["/api/public/snippets", "/api/public/snippets/2", "/api/shared/pub-share", "/api/snippets/2"]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
      noUid(res.body);
      expect((Array.isArray(res.body) ? res.body : [res.body]).every((s: any) => s.isOwner === false), path).toBe(true);
    }
  });

  it("another signed-in user sees isOwner false on my public snippet", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/snippets/2").set(BOB);
    expect(res.status).toBe(200);
    noUid(res.body);
    expect(res.body.isOwner).toBe(false);
  });

  it("the owner sees isOwner true on list, get, create, update, favorite and publish", async () => {
    const app = await makeApp();
    const responses = [
      await request(app).get("/api/snippets").set(ALICE),
      await request(app).get("/api/snippets/1").set(ALICE),
      await request(app).post("/api/snippets").set(ALICE).send({ title: "n", code: "x()" }),
      await request(app).put("/api/snippets/1").set(ALICE).send({ title: "a-private-2", code: "secret()", language: "python" }),
      await request(app).post("/api/snippets/1/favorite").set(ALICE),
      await request(app).post("/api/snippets/1/publish").set(ALICE),
    ];
    for (const res of responses) {
      expect(res.status).toBeLessThan(300);
      noUid(res.body);
      expect((Array.isArray(res.body) ? res.body : [res.body]).every((s: any) => s.isOwner === true)).toBe(true);
    }
  });

  it("collection snippet lists mark only the caller's own snippets as theirs", async () => {
    state.items.push({ collectionId: 11, snippetId: 2 }, { collectionId: 11, snippetId: 3 });
    const app = await makeApp();
    const res = await request(app).get("/api/collections/11/snippets").set(BOB);
    expect(res.status).toBe(200);
    noUid(res.body);
    const byId = Object.fromEntries(res.body.map((s: any) => [s.id, s.isOwner]));
    expect(byId).toEqual({ 2: false, 3: true });
  });
});

describe("GET /api/health", () => {
  it("answers 200 with the database time when the database is up", async () => {
    const app = await makeApp();
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.database).toBe("connected");
  });

  it("answers 503 without the raw database error when the database is down", async () => {
    db.fail = true;
    const app = await makeApp();
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: "unhealthy", database: "disconnected" });
    expect(res.body).not.toHaveProperty("error");
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|5432|password|codepatchwork/);
  });
});

describe("WP2: public viewer ownership, private favorites redaction, and scoped /api/meta", () => {
  beforeEach(() => {
    // Give Alice's public snippet isFavorite: true so we can prove non-owners never see it
    state.snippets.set(2, {
      ...state.snippets.get(2),
      isFavorite: true,
    });
  });

  it("GET /api/public/snippets and /:id mark owner with Cache-Control: private, no-cache and redact favorites for others", async () => {
    const app = await makeApp();

    // Owner (Alice) sees isOwner: true and her own isFavorite: true, with Cache-Control: private, no-cache
    const ownerList = await request(app).get("/api/public/snippets").set(ALICE);
    expect(ownerList.status).toBe(200);
    expect(ownerList.headers["cache-control"]).toBe("private, no-cache");
    expect(ownerList.body).toHaveLength(1);
    expect(ownerList.body[0].isOwner).toBe(true);
    expect(ownerList.body[0].isFavorite).toBe(true);
    expect(ownerList.body[0]).not.toHaveProperty("userId");

    const ownerItem = await request(app).get("/api/public/snippets/2").set(ALICE);
    expect(ownerItem.status).toBe(200);
    expect(ownerItem.headers["cache-control"]).toBe("private, no-cache");
    expect(ownerItem.body.isOwner).toBe(true);
    expect(ownerItem.body.isFavorite).toBe(true);
    expect(ownerItem.body).not.toHaveProperty("userId");

    // Another signed-in user (Bob) sees isOwner: false and isFavorite: false, with Cache-Control: private, no-cache
    const bobList = await request(app).get("/api/public/snippets").set(BOB);
    expect(bobList.status).toBe(200);
    expect(bobList.headers["cache-control"]).toBe("private, no-cache");
    expect(bobList.body[0].isOwner).toBe(false);
    expect(bobList.body[0].isFavorite).toBe(false);
    expect(bobList.body[0]).not.toHaveProperty("userId");

    const bobItem = await request(app).get("/api/public/snippets/2").set(BOB);
    expect(bobItem.status).toBe(200);
    expect(bobItem.headers["cache-control"]).toBe("private, no-cache");
    expect(bobItem.body.isOwner).toBe(false);
    expect(bobItem.body.isFavorite).toBe(false);

    // Anonymous and bad-token callers still get 200 with isOwner: false and isFavorite: false
    const anonList = await request(app).get("/api/public/snippets");
    expect(anonList.status).toBe(200);
    expect(anonList.body[0].isOwner).toBe(false);
    expect(anonList.body[0].isFavorite).toBe(false);

    const badTokList = await request(app)
      .get("/api/public/snippets")
      .set({ Authorization: "Bearer garbage-token" });
    expect(badTokList.status).toBe(200);
    expect(badTokList.headers["cache-control"]).toBe("private, no-cache");
    expect(badTokList.body[0].isOwner).toBe(false);
    expect(badTokList.body[0].isFavorite).toBe(false);

    const badTokItem = await request(app)
      .get("/api/public/snippets/2")
      .set({ Authorization: "Bearer garbage-token" });
    expect(badTokItem.status).toBe(200);
    expect(badTokItem.headers["cache-control"]).toBe("private, no-cache");
    expect(badTokItem.body.isOwner).toBe(false);
    expect(badTokItem.body.isFavorite).toBe(false);

    // Shared endpoint and /api/snippets/:id also redact isFavorite for non-owners
    const shared = await request(app).get("/api/shared/pub-share");
    expect(shared.status).toBe(200);
    expect(shared.body.isFavorite).toBe(false);

    const bobDirect = await request(app).get("/api/snippets/2").set(BOB);
    expect(bobDirect.status).toBe(200);
    expect(bobDirect.body.isOwner).toBe(false);
    expect(bobDirect.body.isFavorite).toBe(false);
  });

  it("Bob asking for visibility=private gets nothing of Alice's from either endpoint and no userId leaks", async () => {
    const app = await makeApp();

    const bobMine = await request(app).get("/api/snippets?visibility=private").set(BOB);
    expect(bobMine.status).toBe(200);
    expect(bobMine.body.map((s: any) => s.id)).toEqual([3]);
    expect(JSON.stringify(bobMine.body)).not.toContain("a-private");
    expect(JSON.stringify(bobMine.body)).not.toContain("userId");

    const bobPublic = await request(app).get("/api/public/snippets?visibility=private").set(BOB);
    expect(bobPublic.status).toBe(200);
    // Must only return public snippets (id 2), never Alice's private snippet (id 1) or Bob's private (id 3)
    expect(bobPublic.body.map((s: any) => s.id)).toEqual([2]);
    expect(bobPublic.body[0].isOwner).toBe(false);
    expect(bobPublic.body[0].isFavorite).toBe(false);
    expect(JSON.stringify(bobPublic.body)).not.toContain("a-private");
    expect(JSON.stringify(bobPublic.body)).not.toContain("userId");

    // Forged visibility value changes nothing about ownership
    const forged = await request(app).get("/api/snippets?visibility=admin").set(BOB);
    expect(forged.status).toBe(200);
    expect(forged.body.map((s: any) => s.id)).toEqual([3]);
  });

  it("GET /api/meta narrows languages and tags by visibility while keeping total counts intact", async () => {
    const app = await makeApp();

    const privMeta = await request(app).get("/api/meta?visibility=private").set(ALICE);
    expect(privMeta.status).toBe(200);
    expect(privMeta.headers["cache-control"]).toBe("private, no-cache");
    expect(privMeta.body.languages).toEqual([{ name: "python", count: 1 }]);
    expect(privMeta.body.tags).toEqual([{ name: "alice-secret-tag", count: 1 }]);
    expect(privMeta.body.counts).toEqual({ total: 2, favorites: 2, public: 1, collections: 1 });

    const pubMeta = await request(app).get("/api/meta?visibility=public").set(ALICE);
    expect(pubMeta.status).toBe(200);
    expect(pubMeta.body.languages).toEqual([{ name: "go", count: 1 }]);
    expect(pubMeta.body.tags).toEqual([{ name: "shared-tag", count: 1 }]);
    expect(pubMeta.body.counts).toEqual({ total: 2, favorites: 2, public: 1, collections: 1 });

    // Unknown visibility value is ignored (returns all languages and tags)
    const bogusMeta = await request(app).get("/api/meta?visibility=bogus").set(ALICE);
    expect(bogusMeta.status).toBe(200);
    expect(bogusMeta.body.languages.map((l: any) => l.name).sort()).toEqual(["go", "python"]);
    expect(bogusMeta.body.counts).toEqual({ total: 2, favorites: 2, public: 1, collections: 1 });

    // Signed out ignores visibility and always reports favorites: 0
    const anonMeta = await request(app).get("/api/meta?visibility=private");
    expect(anonMeta.status).toBe(200);
    expect(anonMeta.body.languages).toEqual([{ name: "go", count: 1 }]);
    expect(anonMeta.body.counts).toEqual({ total: 1, favorites: 0, public: 1, collections: 0 });
  });
});
