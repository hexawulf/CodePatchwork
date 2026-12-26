/**
 * Prism's grammars need quadratic time on some inputs, for example one very long word. These caps
 * keep the worst case short, so that one snippet cannot freeze a page that shows many.
 */
export const PREVIEW_MAX_CHARS = 2_000;
export const HIGHLIGHT_MAX_CHARS = 10_000;
export const HIGHLIGHT_MAX_LINE_CHARS = 2_000;

export interface CodePreview {
  text: string;
  truncated: boolean;
  /** Whole lines that are not shown. */
  hiddenLines: number;
}

/** The first `maxLines` lines, and at most PREVIEW_MAX_CHARS characters of them. */
export function previewCode(code: string, maxLines: number): CodePreview {
  const lines = code.split("\n");
  let text = lines.length > maxLines ? lines.slice(0, maxLines).join("\n") : code;
  if (text.length > PREVIEW_MAX_CHARS) {
    // Do not cut a surrogate pair in half.
    const end = /[\uD800-\uDBFF]/.test(text[PREVIEW_MAX_CHARS - 1]) ? PREVIEW_MAX_CHARS - 1 : PREVIEW_MAX_CHARS;
    text = text.slice(0, end);
  }
  return {
    text,
    truncated: text.length < code.length,
    hiddenLines: lines.length - text.split("\n").length,
  };
}

/** False when the code is too long to highlight; it is then shown as plain text. */
export function canHighlight(code: string): boolean {
  return (
    code.length <= HIGHLIGHT_MAX_CHARS &&
    code.split("\n").every((line) => line.length <= HIGHLIGHT_MAX_LINE_CHARS)
  );
}
