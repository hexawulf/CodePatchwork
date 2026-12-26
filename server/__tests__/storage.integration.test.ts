import { afterAll, beforeAll, describe, expect, it } from "vitest";

const HAS_TEST_DB = Boolean(process.env.TEST_DATABASE_URL);
const REQUIRE_DB = Boolean(process.env.CI || process.env.REQUIRE_TEST_DB);

if (REQUIRE_DB && !HAS_TEST_DB) {
  throw new Error(
    "TEST_DATABASE_URL is required when CI or REQUIRE_TEST_DB is set; PostgreSQL integration tests must never skip.",
  );
}

describe.skipIf(!HAS_TEST_DB)("DatabaseStorage (real PostgreSQL integration)", () => {
  let storage: typeof import("../storage").storage;
  let pool: typeof import("../db").pool;
  const uid = `int-user-${Date.now()}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    const dbMod = await import("../db");
    const storageMod = await import("../storage");
    pool = dbMod.pool;
    storage = storageMod.storage;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM comments WHERE userid = $1", [uid]);
      await pool.query(
        'DELETE FROM "collectionItems" WHERE collectionid IN (SELECT id FROM collections WHERE userid = $1)',
        [uid],
      );
      await pool.query("DELETE FROM collections WHERE userid = $1", [uid]);
      await pool.query("DELETE FROM snippets WHERE userid = $1", [uid]);
      await pool.query("DELETE FROM users WHERE id = $1", [uid]);
      await pool.end();
    }
  });

  it("persists users, snippets, multi-tag filters, collectionItems, comments, and cascading deletes", async () => {
    // 1. User upsert
    const user = await storage.upsertUser({
      id: uid,
      email: `${uid}@example.test`,
      displayName: "Integration Tester",
      photoURL: null,
    });
    expect(user.id).toBe(uid);
    expect((await storage.getUser(uid))?.displayName).toBe("Integration Tester");

    // 2. Snippets (public + private) + update + viewCount + favorite + public toggles
    const pub = await storage.createSnippet({
      title: "100% Async_Python Snippet",
      description: "Tests ILIKE wildcard escaping and GIN multi-tag lookup",
      code: "async def run():\n    return 42\n",
      language: "python",
      tags: ["python", "async", "integration"],
      userId: uid,
      isPublic: true,
      isFavorite: true,
    });
    const priv = await storage.createSnippet({
      title: "Private Secret Helper",
      description: "Owner only",
      code: "const secret = true;",
      language: "typescript",
      tags: ["ts", "private"],
      userId: uid,
      isPublic: false,
      isFavorite: false,
    });
    expect(pub.id).toBeGreaterThan(0);
    expect(priv.id).toBeGreaterThan(0);

    const updatedPriv = await storage.updateSnippet(priv.id, {
      title: "Private Secret Helper v2",
      code: "const secret = 2;",
      language: "typescript",
      description: "Updated",
      tags: ["ts", "private"],
      isPublic: false,
      isFavorite: false,
    });
    expect(updatedPriv.title).toBe("Private Secret Helper v2");

    await storage.incrementSnippetViewCount(pub.id);
    expect((await storage.getSnippet(pub.id))?.viewCount).toBe(1);

    const favToggled = await storage.toggleSnippetFavorite(priv.id);
    expect(favToggled.isFavorite).toBe(true);
    await storage.toggleSnippetFavorite(priv.id);

    const published = await storage.setSnippetPublic(priv.id, true);
    expect(published.isPublic).toBe(true);
    expect(published.shareId).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect((await storage.setSnippetPublic(priv.id, false)).isPublic).toBe(false);
    expect((await storage.setSnippetPublic(priv.id, false)).isPublic).toBe(false);

    // 3. Multi-tag filter, wildcard search escaping, languages & tags listing
    const multiTagged = await storage.getSnippets({
      userId: uid,
      tag: ["python", "async"],
    });
    expect(multiTagged.map((s) => s.id)).toEqual([pub.id]);

    const literalPercent = await storage.getSnippets({
      userId: uid,
      search: "100% Async_Python",
    });
    expect(literalPercent.map((s) => s.id)).toEqual([pub.id]);

    const langs = await storage.getLanguages(uid);
    expect(langs).toEqual(expect.arrayContaining(["python", "typescript"]));
    const tags = await storage.getTags(uid);
    expect(tags).toEqual(expect.arrayContaining(["python", "async", "private"]));

    // 4. Share ID generation & lookup
    const shareId = await storage.generateShareId(pub.id);
    expect(shareId.length).toBeGreaterThanOrEqual(8);
    const byShare = await storage.getSnippetByShareId(shareId);
    expect(byShare?.id).toBe(pub.id);

    // 5. Collections + real "collectionItems" mapping + update + remove
    const col = await storage.createCollection({
      name: "Integration Python Pack",
      description: "Verifies real collectionItems table mapping",
      userId: uid,
    });
    const renamedCol = await storage.updateCollection(col.id, {
      name: "Integration Python Pack v2",
      description: "Renamed",
    });
    expect(renamedCol.name).toBe("Integration Python Pack v2");

    const item1 = await storage.addSnippetToCollection({
      collectionId: col.id,
      snippetId: pub.id,
    });
    // Idempotent duplicate add must return the existing row without throwing
    const itemDup = await storage.addSnippetToCollection({
      collectionId: col.id,
      snippetId: pub.id,
    });
    expect(itemDup.id).toBe(item1.id);

    const colSnippets = await storage.getCollectionSnippets(col.id);
    expect(colSnippets.map((s) => s.id)).toEqual([pub.id]);

    const colIds = await storage.getSnippetCollectionIds(pub.id, uid);
    expect(colIds).toEqual([col.id]);

    const colsWithCount = await storage.getCollections(uid);
    const matchedCol = colsWithCount.find((c) => c.id === col.id);
    expect(matchedCol?.snippetCount).toBe(1);

    await storage.removeSnippetFromCollection(col.id, pub.id);
    expect(await storage.getCollectionSnippets(col.id)).toEqual([]);
    await storage.addSnippetToCollection({ collectionId: col.id, snippetId: pub.id });

    // 6. getMeta scoped vs public
    const ownerMeta = await storage.getMeta(uid);
    expect(ownerMeta.counts.total).toBe(2);
    expect(ownerMeta.counts.public).toBe(1);
    expect(ownerMeta.counts.favorites).toBe(1);
    expect(ownerMeta.counts.collections).toBe(1);

    // 7. Comments CRUD + transactional cascading deleteSnippet
    const comment = await storage.createComment({
      snippetId: pub.id,
      content: "Integration check comment",
      userId: uid,
    });
    expect((await storage.getComment(comment.id))?.content).toBe("Integration check comment");
    const editedComment = await storage.updateComment(comment.id, {
      content: "Integration check comment edited",
    });
    expect(editedComment.content).toBe("Integration check comment edited");

    const commentToDelete = await storage.createComment({
      snippetId: pub.id,
      content: "Temp comment",
      userId: uid,
    });
    await storage.deleteComment(commentToDelete.id);
    expect(await storage.getComment(commentToDelete.id)).toBeUndefined();

    const rows = await storage.getCommentsBySnippetId(pub.id);
    expect(rows.map((c) => c.id)).toEqual([comment.id]);
    expect(rows[0]).toMatchObject({ userId: uid, displayName: "Integration Tester" });

    await storage.deleteSnippet(pub.id);
    expect(await storage.getSnippet(pub.id)).toBeUndefined();
    expect(await storage.getCommentsBySnippetId(pub.id)).toEqual([]);
    expect(await storage.getCollectionSnippets(col.id)).toEqual([]);

    // 8. Transactional deleteCollection
    await storage.addSnippetToCollection({ collectionId: col.id, snippetId: priv.id });
    await storage.deleteCollection(col.id);
    expect(await storage.getCollection(col.id)).toBeUndefined();
    expect(await storage.getSnippetCollectionIds(priv.id, uid)).toEqual([]);
  });

  it("WP2: treats NULL ispublic rows as private so list and meta counts agree, scopes meta facets, and zeroes signed-out favorites", async () => {
    await storage.upsertUser({
      id: uid,
      email: `${uid}@example.test`,
      displayName: "Integration Tester",
      photoURL: null,
    });

    const pubFav = await storage.createSnippet({
      title: "WP2 Public Favorite",
      code: "print('pub')",
      language: "go",
      tags: ["wp2-pub"],
      userId: uid,
      isPublic: true,
      isFavorite: true,
    });
    const explicitPriv = await storage.createSnippet({
      title: "WP2 Explicit Private",
      code: "print('priv')",
      language: "python",
      tags: ["wp2-priv"],
      userId: uid,
      isPublic: false,
      isFavorite: false,
    });
    // Insert a row with ispublic = NULL directly to simulate legacy NULL data
    const nullInsert = await pool.query<{ id: number }>(
      `INSERT INTO snippets (title, code, language, tags, userid, ispublic, isfavorite)
       VALUES ($1, $2, $3, $4, $5, NULL, false)
       RETURNING id`,
      ["WP2 Null IsPublic", "echo null", "ruby", ["wp2-null"], uid],
    );
    const nullId = nullInsert.rows[0].id;

    try {
      const privList = await storage.getSnippets({ userId: uid, isPublic: false });
      const pubList = await storage.getSnippets({ userId: uid, isPublic: true });
      const allMeta = await storage.getMeta(uid);
      const privMeta = await storage.getMeta(uid, "private");
      const pubMeta = await storage.getMeta(uid, "public");
      const anonMeta = await storage.getMeta();

      // Private list must include BOTH explicit false and NULL, matching (total - public)
      expect(privList.map((s) => s.id)).toContain(explicitPriv.id);
      expect(privList.map((s) => s.id)).toContain(nullId);
      expect(privList.map((s) => s.id)).not.toContain(pubFav.id);
      expect(privList.length).toBe(allMeta.counts.total - allMeta.counts.public);
      expect(pubList.map((s) => s.id)).toEqual([pubFav.id]);

      // Scoped /api/meta narrows languages & tags only; counts stay full user totals
      expect(privMeta.languages.map((l: { name: string }) => l.name)).toContain("ruby");
      expect(privMeta.languages.map((l: { name: string }) => l.name)).not.toContain("go");
      expect(privMeta.tags.map((t: { name: string }) => t.name)).toContain("wp2-null");
      expect(privMeta.tags.map((t: { name: string }) => t.name)).not.toContain("wp2-pub");
      expect(privMeta.counts).toEqual(allMeta.counts);

      expect(pubMeta.languages.map((l: { name: string }) => l.name)).toEqual(["go"]);
      expect(pubMeta.tags.map((t: { name: string }) => t.name)).toEqual(["wp2-pub"]);
      expect(pubMeta.counts).toEqual(allMeta.counts);

      // Signed-out /api/meta must NEVER expose owner favorites
      expect(anonMeta.counts.favorites).toBe(0);
    } finally {
      await storage.deleteSnippet(pubFav.id);
      await storage.deleteSnippet(explicitPriv.id);
      await storage.deleteSnippet(nullId);
    }
  });

  it("AUTHN-001: two accounts with the same address can both sign in", async () => {
    const other = `${uid}-second`;
    const row = { email: `${uid}@example.test`, displayName: "X", photoURL: null };
    try {
      await storage.upsertUser({ id: uid, ...row });
      expect((await storage.upsertUser({ id: other, ...row })).id).toBe(other);
    } finally {
      await pool.query("DELETE FROM users WHERE id = $1", [other]);
    }
  });

  it("API-101 and API-106: bounds a list by code size and reports usage", async () => {
    const who = `${uid}-usage`;
    const make = (title: string, code: string, isPublic: boolean) =>
      storage.createSnippet({ title, code, language: "text", userId: who, isPublic });
    try {
      expect(await storage.getSnippetUsage(who)).toEqual({ snippets: 0, publicSnippets: 0, codeBytes: 0 });
      await make("oldest", "a".repeat(600), true);
      await make("middle", "\u20ac".repeat(100), true); // 300 bytes
      await make("private", "p".repeat(10), false);
      await make("newest", "c".repeat(500), true);
      expect(await storage.getSnippetUsage(who)).toEqual({ snippets: 4, publicSnippets: 3, codeBytes: 1410 });

      const list = async (maxCodeBytes: number, limit = 500, offset = 0) =>
        (await storage.getSnippets({ userId: who, isPublic: true, maxCodeBytes, limit, offset })).map((s) => s.title);
      expect(await list(5_000)).toEqual(["newest", "middle", "oldest"]);
      expect(await list(800)).toEqual(["newest", "middle"]);
      expect(await list(799)).toEqual(["newest"]);
      expect(await list(499)).toEqual([]);
      expect(await list(5_000, 1, 1)).toEqual(["middle"]);
    } finally {
      await pool.query("DELETE FROM snippets WHERE userid = $1", [who]);
    }
  });

  it("INJECTION-003: a statement over the time limit is cancelled and recognised", async () => {
    const { isDatabaseBusy } = await import("../dbErrors");
    expect((await pool.query("SHOW statement_timeout")).rows[0].statement_timeout).toBe("10s");
    const client = await pool.connect();
    try {
      await client.query("SET statement_timeout = 50");
      const err = await client.query("SELECT pg_sleep(2)").catch((e: unknown) => e);
      expect(isDatabaseBusy(err)).toBe(true);
      expect(isDatabaseBusy(new Error("Failed query", { cause: err }))).toBe(true);
      expect(isDatabaseBusy(new Error("other"))).toBe(false);
    } finally {
      client.release(true);
    }
  });

  it("LOGIC-004: deleteUser removes everything of that user and nothing else", async () => {
    const [gone, stays] = [`${uid}-gone`, `${uid}-stays`];
    const make = async (owner: string) => {
      await storage.upsertUser({ id: owner, email: null, displayName: owner, photoURL: null });
      const snippet = await storage.createSnippet({ title: owner, code: "x", language: "go", userId: owner, isPublic: true });
      const collection = await storage.createCollection({ name: owner, userId: owner });
      return { snippet, collection };
    };
    const a = await make(gone);
    const b = await make(stays);
    try {
      // Both comment on both snippets, and both collect both snippets.
      for (const s of [a.snippet, b.snippet]) {
        for (const userId of [gone, stays]) await storage.createComment({ snippetId: s.id, userId, content: userId });
        for (const c of [a.collection, b.collection]) {
          await storage.addSnippetToCollection({ collectionId: c.id, snippetId: s.id });
        }
      }

      await storage.deleteUser(gone);

      expect(await storage.getUser(gone)).toBeUndefined();
      expect(await storage.getSnippet(a.snippet.id)).toBeUndefined();
      expect(await storage.getCollection(a.collection.id)).toBeUndefined();
      expect(await storage.getCommentsBySnippetId(a.snippet.id)).toEqual([]);
      expect((await storage.getCommentsBySnippetId(b.snippet.id)).map((c) => c.userId)).toEqual([stays]);
      expect((await storage.getCollectionSnippets(b.collection.id)).map((s) => s.id)).toEqual([b.snippet.id]);
      const items = await pool.query(
        'SELECT 1 FROM "collectionItems" WHERE snippetid = $1 OR collectionid = $2',
        [a.snippet.id, a.collection.id],
      );
      expect(items.rowCount).toBe(0);
      expect(await storage.getUser(stays)).toBeDefined();

      await expect(storage.deleteUser(gone)).resolves.toBeUndefined(); // twice is fine
    } finally {
      await storage.deleteUser(gone);
      await storage.deleteUser(stays);
    }
  });

  it("reads only the preview fields for a share page, and recognises text that cannot be stored", async () => {
    const { isUnstorableText, isDatabaseBusy } = await import("../dbErrors");
    const { errorInfo } = await import("../logFields");
    const s = await storage.createSnippet({ title: "p", code: "x", language: "go", userId: uid, isPublic: true });
    const shareId = await storage.generateShareId(s.id);
    expect(await storage.getSharePreview(shareId)).toEqual({ title: "p", description: null, language: "go", isPublic: true });
    await storage.deleteSnippet(s.id);

    const values = { title: "SECRET-TITLE\u0000", code: "x", language: "go", userId: uid };
    const err = await storage.createSnippet(values).catch((e: unknown) => e);
    expect(isUnstorableText(err)).toBe(true);
    expect(isDatabaseBusy(err)).toBe(false);
    const tagErr = await storage.createSnippet({ ...values, title: "t", tags: ["a\u0000"] }).catch((e: unknown) => e);
    expect(isUnstorableText(tagErr)).toBe(true);
    expect(isUnstorableText(await storage.getSnippets({ search: "\u0000" }).catch((e: unknown) => e))).toBe(true);
    // Drizzle's message holds the parameters; what goes to the log does not.
    expect(String((err as Error).message)).toContain("SECRET-TITLE");
    expect(errorInfo(err)).toMatchObject({ cause: "22021" });
    expect(JSON.stringify(errorInfo(err))).not.toContain("SECRET");
  });
});
