/**
 * Release date of `version` from the CHANGELOG, as YYYY-MM-DD, or null when the section is
 * missing or undated (for example "## [Unreleased]"). Accepts an em dash or a hyphen.
 */
export function parseReleaseDate(changelog: string, version: string): string | null {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const heading = new RegExp(`^## \\[${escaped}\\]\\s+[—-]\\s+(\\d{4}-\\d{2}-\\d{2})\\s*$`, "m");
  return changelog.match(heading)?.[1] ?? null;
}
