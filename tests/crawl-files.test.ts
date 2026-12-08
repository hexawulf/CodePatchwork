// /llms.txt is copied from public/ into the build and served by express.static
// before the SPA fallback, so it must be a real Markdown summary, not HTML.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const LLMS = readFileSync(new URL("../public/llms.txt", import.meta.url), "utf8");

describe("llms.txt", () => {
  it("starts with the app name and a one-line summary", () => {
    expect(LLMS.startsWith("# CodePatchwork\n\n> ")).toBe(true);
    expect(LLMS).not.toMatch(/<html/i);
  });

  it("links the live app and the no-login demo with absolute URLs only", () => {
    expect(LLMS).toContain("](https://codepatchwork.com/)");
    expect(LLMS).toContain("](https://codepatchwork.com/demo)");
    expect(LLMS).not.toMatch(/\]\((?!https:\/\/)/);
  });
});
