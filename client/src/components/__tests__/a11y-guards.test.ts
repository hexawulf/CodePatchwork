import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Source guards for two WCAG 2.1 AA failures that axe found in the signed-in library
 * (button-name on two Select triggers, color-contrast on dimmed counts in the active sidebar
 * item). The browser-level check is e2e/demo.spec.ts; these fail fast without a browser.
 */
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** Opening tags of an element, including multi-line attributes. */
function openingTags(source: string, tag: string): string[] {
  return [...source.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "g"))].map((m) => m[0]);
}

describe("library toolbar", () => {
  it("gives every Select trigger on the library page an accessible name", () => {
    const triggers = openingTags(read("pages/Home.tsx"), "SelectTrigger");
    expect(triggers.length).toBeGreaterThanOrEqual(2);
    for (const trigger of triggers) expect(trigger, trigger).toMatch(/aria-label="[^"]+"/);
  });
});

describe("sidebar counts", () => {
  const sidebar = read("components/Sidebar.tsx");

  it("does not dim counts with a fixed opacity (fails contrast on the active item)", () => {
    expect(sidebar).not.toMatch(/className="text-xs opacity-70"/);
    expect(sidebar).not.toMatch(/className="text-\[11px\] opacity-65"/);
    expect(sidebar).not.toMatch(/className="opacity-70"/);
  });

  it("only dims a count when its row is not active", () => {
    expect(sidebar).toMatch(/!active && "opacity-70"/);
  });
});
