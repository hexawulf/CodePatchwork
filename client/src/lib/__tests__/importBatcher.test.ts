import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_BATCH_BYTES,
  MAX_IMPORT_BATCH_ITEMS,
  applyImportVisibility,
  buildImportBatches,
  parseImportPreview,
  utf8ByteLength,
  type CleanImportItem,
} from "../importBatcher";

function makeItem(index: number, code = `console.log(${index});`, title = `Snippet ${index}`): CleanImportItem {
  return {
    title,
    code,
    language: "javascript",
    description: "",
    tags: [],
    isFavorite: false,
    isPublic: false,
  };
}

function payloadBytes(batch: CleanImportItem[]): number {
  return utf8ByteLength(JSON.stringify({ snippets: batch }));
}

describe("buildImportBatches", () => {
  it("handles 0, 1, 100, 101, and 226 items with max 100 items per batch", () => {
    expect(buildImportBatches([])).toEqual({ batches: [], oversized: [] });

    const one = buildImportBatches([makeItem(1)]);
    expect(one.oversized).toEqual([]);
    expect(one.batches.map((b) => b.length)).toEqual([1]);

    const hundred = buildImportBatches(Array.from({ length: 100 }, (_, i) => makeItem(i)));
    expect(hundred.oversized).toEqual([]);
    expect(hundred.batches.map((b) => b.length)).toEqual([100]);

    const hundredOne = buildImportBatches(Array.from({ length: 101 }, (_, i) => makeItem(i)));
    expect(hundredOne.oversized).toEqual([]);
    expect(hundredOne.batches.map((b) => b.length)).toEqual([100, 1]);

    const twoTwentySix = buildImportBatches(Array.from({ length: 226 }, (_, i) => makeItem(i)));
    expect(twoTwentySix.oversized).toEqual([]);
    expect(twoTwentySix.batches.map((b) => b.length)).toEqual([100, 100, 26]);
    expect(twoTwentySix.batches.flat().map((s) => s.title)).toEqual(
      Array.from({ length: 226 }, (_, i) => `Snippet ${i}`),
    );
  });

  it("splits multi-byte UTF-8 text by UTF-8 byte size at the 900 KB boundary", () => {
    // Each 4-byte emoji is 2 UTF-16 code units (length=2) but 4 UTF-8 bytes.
    // 110,000 emojis = 220,000 chars (< 900K chars) but ~440,000 UTF-8 bytes.
    // Two such items are ~880 KB (fits in 1 batch); three are ~1.32 MB (must split!).
    const chunk = "🧪".repeat(110_000);
    const items = [
      makeItem(0, chunk, "Emoji A"),
      makeItem(1, chunk, "Emoji B"),
      makeItem(2, chunk, "Emoji C"),
    ];
    // Sanity check: total JS string .length is under 900K, while UTF-8 bytes exceed 900 KB
    expect(JSON.stringify({ snippets: items }).length).toBeLessThan(MAX_IMPORT_BATCH_BYTES);
    expect(payloadBytes(items)).toBeGreaterThan(MAX_IMPORT_BATCH_BYTES);

    const { batches, oversized } = buildImportBatches(items);
    expect(oversized).toEqual([]);
    expect(batches.length).toBe(2);
    expect(batches.map((b) => b.length)).toEqual([2, 1]);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(MAX_IMPORT_BATCH_ITEMS);
      expect(payloadBytes(batch)).toBeLessThanOrEqual(MAX_IMPORT_BATCH_BYTES);
    }
  });

  it("respects an exact byte boundary with multi-byte CJK characters", () => {
    // Each CJK char is 1 UTF-16 code unit and 3 UTF-8 bytes.
    const itemA = makeItem(0, "漢".repeat(100), "CJK A"); // > 300 bytes
    const itemB = makeItem(1, "字".repeat(100), "CJK B");
    const exactOneLimit = payloadBytes([itemA]);

    // Limit allows exactly itemA, not itemA + itemB
    const split = buildImportBatches([itemA, itemB], { maxBytes: exactOneLimit });
    expect(split.oversized).toEqual([]);
    expect(split.batches).toHaveLength(2);
    expect(split.batches[0]).toEqual([itemA]);
    expect(split.batches[1]).toEqual([itemB]);

    // Limit 1 byte smaller than itemA flags itemA as oversized, while a small item still passes
    const small = makeItem(2, "x", "Small OK");
    const tooSmall = buildImportBatches([itemA, small], { maxBytes: exactOneLimit - 1 });
    expect(tooSmall.oversized).toHaveLength(1);
    expect(tooSmall.oversized[0]).toMatchObject({ index: 0, title: "CJK A" });
    expect(tooSmall.batches).toEqual([[small]]);
  });

  it("reports a single oversized item by title without stopping the rest", () => {
    const hugeCode = "a".repeat(MAX_IMPORT_BATCH_BYTES + 1024);
    const items = [
      makeItem(0, "const before = 1;", "Before Huge"),
      makeItem(1, hugeCode, "Monster Snippet"),
      makeItem(2, "const after = 2;", "After Huge"),
    ];

    const { batches, oversized } = buildImportBatches(items);
    expect(oversized).toHaveLength(1);
    expect(oversized[0].title).toBe("Monster Snippet");
    expect(oversized[0].index).toBe(1);
    expect(oversized[0].bytes).toBeGreaterThan(MAX_IMPORT_BATCH_BYTES);
    expect(batches).toHaveLength(1);
    expect(batches[0].map((s) => s.title)).toEqual(["Before Huge", "After Huge"]);
  });

  it("splits a 1.5 MB export (50 x 30 KB) into size-safe batches", () => {
    const items = Array.from({ length: 50 }, (_, i) =>
      makeItem(i, "x".repeat(30_000), `Large ${i}`),
    );
    expect(payloadBytes(items)).toBeGreaterThan(1_500_000);

    const { batches, oversized } = buildImportBatches(items);
    expect(oversized).toEqual([]);
    expect(batches.length).toBeGreaterThanOrEqual(2);
    expect(batches.flat()).toHaveLength(50);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(MAX_IMPORT_BATCH_ITEMS);
      expect(payloadBytes(batch)).toBeLessThanOrEqual(MAX_IMPORT_BATCH_BYTES);
    }
  });
});

describe("parseImportPreview", () => {
  it("normalizes valid snippets and counts skipped entries without code", () => {
    const raw = JSON.stringify([
      { title: "Valid", code: "return 1;", language: "ts", tags: ["a", 42], isFavorite: true, isPublic: true },
      { title: "No code", code: "   " },
      { code: "print(1)" },
    ]);
    const preview = parseImportPreview(raw);
    expect(preview.error).toBeNull();
    expect(preview.skipped).toBe(1);
    expect(preview.valid).toEqual([
      {
        title: "Valid",
        code: "return 1;",
        language: "ts",
        description: "",
        tags: ["a"],
        isFavorite: true,
        isPublic: true,
      },
      {
        title: "Untitled Snippet",
        code: "print(1)",
        language: "text",
        description: "",
        tags: [],
        isFavorite: false,
        isPublic: false,
      },
    ]);
  });

  it("reports invalid JSON cleanly", () => {
    expect(parseImportPreview("{bad")).toEqual({
      valid: [],
      skipped: 0,
      error: "Invalid JSON format.",
    });
  });
});

import { ApiError } from "../apiError";
import { runBatchedImport } from "../importBatcher";

describe("runBatchedImport", () => {
  it("sends batches sequentially and reports progress after each batch", async () => {
    const items = Array.from({ length: 226 }, (_, i) => makeItem(i));
    const { batches } = buildImportBatches(items);
    const seenProgress: Array<{ processed: number; total: number; saved: number }> = [];
    const seenSizes: number[] = [];

    const outcome = await runBatchedImport(
      batches,
      async (batch) => {
        seenSizes.push(batch.length);
        return {
          success: batch.map((s, idx) => ({ id: idx + 1, title: s.title })),
          failed: [],
        };
      },
      (p) => seenProgress.push({ ...p }),
    );

    expect(seenSizes).toEqual([100, 100, 26]);
    expect(seenProgress).toEqual([
      { processed: 0, total: 226, saved: 0 },
      { processed: 100, total: 226, saved: 100 },
      { processed: 200, total: 226, saved: 200 },
      { processed: 226, total: 226, saved: 226 },
    ]);
    expect(outcome).toEqual({
      savedCount: 226,
      failedItems: [],
      remaining: [],
      stoppedError: null,
      statusCode: null,
      noResponse: false,
    });
  });

  it("stops on HTTP 429 or 500, reports saved count, and returns only unsent items for retry", async () => {
    const items = Array.from({ length: 250 }, (_, i) => makeItem(i));
    const { batches } = buildImportBatches(items);
    let call = 0;

    const firstAttempt = await runBatchedImport(batches, async (batch) => {
      call++;
      if (call === 2) {
        throw new ApiError(429, "Too many write requests");
      }
      return {
        success: batch.map((s, idx) => ({ id: idx + 1, title: s.title })),
        failed: [],
      };
    });

    expect(firstAttempt.savedCount).toBe(100);
    expect(firstAttempt.statusCode).toBe(429);
    expect(firstAttempt.noResponse).toBe(false);
    expect(firstAttempt.remaining).toHaveLength(150);
    expect(firstAttempt.remaining[0].title).toBe("Snippet 100");
    expect(firstAttempt.remaining[149].title).toBe("Snippet 249");

    // Retrying with only `remaining` saves the exact remaining 150 items without duplicates
    const retryPlan = buildImportBatches(firstAttempt.remaining);
    const secondAttempt = await runBatchedImport(retryPlan.batches, async (batch) => ({
      success: batch.map((s, idx) => ({ id: idx + 101, title: s.title })),
      failed: [],
    }));
    expect(secondAttempt.savedCount).toBe(150);
    expect(secondAttempt.remaining).toEqual([]);
    expect(firstAttempt.savedCount + secondAttempt.savedCount).toBe(250);
  });

  it.each([
    [408, true],
    [502, true],
    [504, true],
    [524, true],
    [413, false],
    [500, false],
  ])("HTTP %i on a batch: unconfirmed = %s", async (status, unconfirmed) => {
    const { batches } = buildImportBatches([makeItem(0)]);
    const outcome = await runBatchedImport(batches, async () => {
      throw new ApiError(status, `${status}: <html>proxy page</html>`);
    });
    expect(outcome.noResponse).toBe(unconfirmed);
    expect(outcome.remaining).toHaveLength(1);
    expect(outcome.stoppedError?.includes("<html>")).toBe(!unconfirmed);
  });

  it("marks network failures without an HTTP response as ambiguous (noResponse: true)", async () => {
    const items = Array.from({ length: 150 }, (_, i) => makeItem(i));
    const { batches } = buildImportBatches(items);
    let call = 0;

    const outcome = await runBatchedImport(batches, async (batch) => {
      call++;
      if (call === 2) {
        throw new TypeError("Failed to fetch");
      }
      return {
        success: batch.map((s, idx) => ({ id: idx + 1, title: s.title })),
        failed: [],
      };
    });

    expect(outcome.savedCount).toBe(100);
    expect(outcome.statusCode).toBeNull();
    expect(outcome.noResponse).toBe(true);
    expect(outcome.remaining).toHaveLength(50);
  });
});

describe("applyImportVisibility (AUTHZ-003)", () => {
  const { valid } = parseImportPreview(
    JSON.stringify([
      { title: "marked", code: "a", isPublic: true },
      { title: "unmarked", code: "b" },
    ]),
  );

  it("imports everything as private by default", () => {
    expect(applyImportVisibility(valid, false).map((i) => i.isPublic)).toEqual([false, false]);
  });

  it("publishes only the marked snippets after the opt-in, and keeps the source items", () => {
    expect(applyImportVisibility(valid, true).map((i) => i.isPublic)).toEqual([true, false]);
    expect(valid[0].isPublic).toBe(true);
  });
});
