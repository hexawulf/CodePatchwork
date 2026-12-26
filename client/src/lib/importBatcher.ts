export const MAX_IMPORT_BATCH_ITEMS = 100;
export const MAX_IMPORT_BATCH_BYTES = 900 * 1024; // 900 KB UTF-8 JSON (under the 1 MB server body limit)

const PAYLOAD_WRAPPER_BYTES = 15; // utf8ByteLength('{"snippets":[]}') === 15
const encoder = new TextEncoder();

export interface CleanImportItem {
  title: string;
  code: string;
  language: string;
  description: string;
  tags: string[];
  isFavorite: boolean;
  isPublic: boolean;
}

export interface OversizedImportItem {
  index: number;
  title: string;
  bytes: number;
}

export interface ImportBatchPlan {
  batches: CleanImportItem[][];
  oversized: OversizedImportItem[];
}

export interface ImportBatchResponse {
  message?: string;
  success?: Array<{ id: number; title: string }>;
  failed?: Array<{ index: number; title: string; reason: string }>;
}

export interface ImportProgress {
  processed: number;
  total: number;
  saved: number;
}

export interface BatchedImportOutcome {
  savedCount: number;
  failedItems: Array<{ title: string; reason: string }>;
  remaining: CleanImportItem[];
  stoppedError: string | null;
  statusCode: number | null;
  /** The app did not answer for the failed batch, so it may already be saved. */
  noResponse: boolean;
}

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

export function parseImportPreview(raw: string): {
  valid: CleanImportItem[];
  skipped: number;
  error: string | null;
} {
  if (!raw.trim()) return { valid: [], skipped: 0, error: null };
  try {
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const valid: CleanImportItem[] = [];
    let skipped = 0;

    for (const item of items) {
      if (!item || typeof item !== "object" || typeof item.code !== "string" || !item.code.trim()) {
        skipped++;
        continue;
      }
      valid.push({
        title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : "Untitled Snippet",
        code: item.code,
        language: typeof item.language === "string" && item.language.trim() ? item.language.trim() : "text",
        description: typeof item.description === "string" ? item.description : "",
        tags: Array.isArray(item.tags)
          ? item.tags.filter((t: unknown): t is string => typeof t === "string")
          : [],
        isFavorite: item.isFavorite === true,
        isPublic: item.isPublic === true,
      });
    }
    return { valid, skipped, error: null };
  } catch {
    return { valid: [], skipped: 0, error: "Invalid JSON format." };
  }
}

/** Imported snippets are private unless the user chose to publish the ones marked public. */
export function applyImportVisibility(
  items: readonly CleanImportItem[],
  publishMarked: boolean,
): CleanImportItem[] {
  return items.map((item) => ({ ...item, isPublic: publishMarked && item.isPublic }));
}

/**
 * Split valid snippets into sequential batches bounded by BOTH item count (default 100)
 * and UTF-8 byte length of the serialized `{ snippets: [...] }` JSON payload (default 900 KB).
 * Any single snippet that exceeds the byte budget on its own is returned in `oversized`
 * by title and does not stop the rest of the items.
 */
export function buildImportBatches(
  items: readonly CleanImportItem[],
  options: { maxItems?: number; maxBytes?: number } = {},
): ImportBatchPlan {
  const maxItems = options.maxItems ?? MAX_IMPORT_BATCH_ITEMS;
  const maxBytes = options.maxBytes ?? MAX_IMPORT_BATCH_BYTES;

  const batches: CleanImportItem[][] = [];
  const oversized: OversizedImportItem[] = [];

  let current: CleanImportItem[] = [];
  let currentBytes = PAYLOAD_WRAPPER_BYTES;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemBytes = utf8ByteLength(JSON.stringify(item));
    const singlePayloadBytes = PAYLOAD_WRAPPER_BYTES + itemBytes;

    if (singlePayloadBytes > maxBytes) {
      oversized.push({
        index: i,
        title: item.title,
        bytes: singlePayloadBytes,
      });
      continue;
    }

    const commaBytes = current.length > 0 ? 1 : 0;
    const wouldExceedItems = current.length >= maxItems;
    const wouldExceedBytes = currentBytes + commaBytes + itemBytes > maxBytes;

    if (current.length > 0 && (wouldExceedItems || wouldExceedBytes)) {
      batches.push(current);
      current = [];
      currentBytes = PAYLOAD_WRAPPER_BYTES;
    }

    const nextComma = current.length > 0 ? 1 : 0;
    current.push(item);
    currentBytes += nextComma + itemBytes;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return { batches, oversized };
}

function getHttpStatus(err: unknown): number | null {
  if (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number"
  ) {
    return (err as { status: number }).status;
  }
  return null;
}

/**
 * True when no answer came from the app itself: the connection dropped, or a proxy
 * answered for it (408, 502 and up, such as 504 or Cloudflare's 52x).
 */
function isUnconfirmed(status: number | null): boolean {
  return status === null || status === 408 || status > 501;
}

/**
 * Send import batches sequentially with progress reporting.
 * Stops immediately on the first HTTP error (e.g. 429/500) or network failure,
 * returning how many items were saved and the exact unsent remainder for retry.
 */
export async function runBatchedImport(
  batches: readonly CleanImportItem[][],
  sendBatch: (batch: CleanImportItem[]) => Promise<ImportBatchResponse>,
  onProgress?: (progress: ImportProgress) => void,
): Promise<BatchedImportOutcome> {
  const total = batches.reduce((sum, batch) => sum + batch.length, 0);
  let processed = 0;
  let savedCount = 0;
  const failedItems: Array<{ title: string; reason: string }> = [];

  onProgress?.({ processed: 0, total, saved: 0 });

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    try {
      const res = await sendBatch(batch);
      const batchSaved = Array.isArray(res.success) ? res.success.length : batch.length;
      savedCount += batchSaved;
      if (Array.isArray(res.failed)) {
        for (const f of res.failed) {
          failedItems.push({ title: f.title, reason: f.reason });
        }
      }
      processed += batch.length;
      onProgress?.({ processed, total, saved: savedCount });
    } catch (err: unknown) {
      const statusCode = getHttpStatus(err);
      const noResponse = isUnconfirmed(statusCode);
      const message = err instanceof Error ? err.message : "Failed to import snippets";
      // A proxy error is an HTML page; show its status instead.
      const stoppedError =
        noResponse && statusCode !== null ? `The server did not answer (HTTP ${statusCode}).` : message;
      const remaining = batches.slice(i).flat();
      return {
        savedCount,
        failedItems,
        remaining,
        stoppedError,
        statusCode,
        noResponse,
      };
    }
  }

  return {
    savedCount,
    failedItems,
    remaining: [],
    stoppedError: null,
    statusCode: null,
    noResponse: false,
  };
}
