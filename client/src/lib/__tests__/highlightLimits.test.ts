import { describe, expect, it } from "vitest";
import { HIGHLIGHT_MAX_CHARS, HIGHLIGHT_MAX_LINE_CHARS, PREVIEW_MAX_CHARS, canHighlight, previewCode } from "../highlightLimits";

describe("previewCode (INJECTION-001)", () => {
  it("leaves short code alone", () => {
    expect(previewCode("a\nb", 9)).toEqual({ text: "a\nb", truncated: false, hiddenLines: 0 });
  });

  it("cuts by lines", () => {
    expect(previewCode("1\n2\n3\n4", 3)).toEqual({ text: "1\n2\n3", truncated: true, hiddenLines: 1 });
  });

  it("cuts one very long line by characters", () => {
    const out = previewCode("a".repeat(100_000), 9);
    expect(out.text).toHaveLength(PREVIEW_MAX_CHARS);
    expect(out).toMatchObject({ truncated: true, hiddenLines: 0 });
  });

  it("counts the lines hidden by the character limit", () => {
    const line = "b".repeat(PREVIEW_MAX_CHARS - 1);
    expect(previewCode(`${line}\nxx\nyy`, 9).hiddenLines).toBe(1);
  });

  it("does not cut an emoji in half", () => {
    const out = previewCode("a".repeat(PREVIEW_MAX_CHARS - 1) + "\u{1F600}".repeat(5), 9);
    expect(out.text.endsWith("a")).toBe(true);
  });
});

describe("canHighlight (INJECTION-001)", () => {
  it("refuses long code and long lines, and accepts both limits", () => {
    const line = "x".repeat(HIGHLIGHT_MAX_LINE_CHARS);
    expect(canHighlight(line)).toBe(true);
    expect(canHighlight(`${line}x`)).toBe(false);
    expect(canHighlight("x\n".repeat(HIGHLIGHT_MAX_CHARS / 2))).toBe(true);
    expect(canHighlight("x\n".repeat(HIGHLIGHT_MAX_CHARS / 2) + "x")).toBe(false);
  });
});
