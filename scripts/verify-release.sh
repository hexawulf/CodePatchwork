#!/usr/bin/env bash
# author: 0xWulf
# description: Verify a CodePatchwork release tag (strict vX.Y.Z, signed by the maintainer, ancestor of origin/main, package.json match, non-empty CHANGELOG section)
# date modified: 2026-12-26

set -euo pipefail

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "Usage: $0 <tag> [release-notes-out]" >&2
  exit 2
fi

TAG="$1"
NOTES_OUT="${2:-}"

if ! [[ "$TAG" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "ERROR: Invalid tag format '${TAG}'. Expected strict vX.Y.Z (e.g. v3.2.0)." >&2
  exit 1
fi

VERSION="${TAG#v}"

if ! TAG_COMMIT="$(git rev-parse --verify "${TAG}^{commit}" 2>/dev/null)"; then
  echo "ERROR: Tag '${TAG}' does not resolve to a commit." >&2
  exit 1
fi

# The primary key fingerprint that release tags must be signed with. The public key has to be in the
# keyring (release.yml imports it from GitHub). The override exists for tests with a throwaway key.
RELEASE_KEY="${RELEASE_KEY_FINGERPRINT:-B8BE507F702AE38055C7412EBF5861E572B765CA}"

if [ "$(git cat-file -t "refs/tags/${TAG}")" != "tag" ]; then
  echo "ERROR: Tag '${TAG}' is not a signed annotated tag." >&2
  exit 1
fi
SIGNATURE="$(git verify-tag --raw "refs/tags/${TAG}" 2>&1 || true)"
SIGNED_BY="$(printf '%s\n' "$SIGNATURE" | awk '$2 == "GOODSIG" { good = 1 } $2 == "VALIDSIG" { key = $NF } END { if (good) print key }')"
if [ "$SIGNED_BY" != "$RELEASE_KEY" ]; then
  echo "ERROR: Tag '${TAG}' has no valid signature of the release key ${RELEASE_KEY}." >&2
  exit 1
fi

if ! git rev-parse --verify origin/main >/dev/null 2>&1; then
  echo "ERROR: Remote tracking ref 'origin/main' is missing (checkout must fetch full history)." >&2
  exit 1
fi

if ! git merge-base --is-ancestor "$TAG_COMMIT" origin/main; then
  echo "ERROR: Tag '${TAG}' (${TAG_COMMIT}) is not an ancestor of origin/main." >&2
  exit 1
fi

PKG_VERSION="$(
  git show "${TAG}:package.json" | node -e '
    const fs = require("node:fs");
    const pkg = JSON.parse(fs.readFileSync(0, "utf8"));
    process.stdout.write(String(pkg.version ?? ""));
  '
)"

if [ "$PKG_VERSION" != "$VERSION" ]; then
  echo "ERROR: Tag version '${VERSION}' does not match package.json version '${PKG_VERSION}'." >&2
  exit 1
fi

NOTES="$(
  git show "${TAG}:CHANGELOG.md" | awk -v heading="## [${VERSION}]" '
    index($0, heading) == 1 {
      rest = substr($0, length(heading) + 1)
      if (rest == "" || rest ~ /^[[:space:]]/) {
        found = 1
        next
      }
    }
    found && /^## / { exit }
    found { print }
    END { if (!found) exit 42 }
  '
)" || {
  rc=$?
  if [ "$rc" -eq 42 ]; then
    echo "ERROR: CHANGELOG.md is missing section '## [${VERSION}]'." >&2
  else
    echo "ERROR: Failed to read CHANGELOG.md for version '${VERSION}'." >&2
  fi
  exit 1
}

if [ -z "$(printf '%s\n' "$NOTES" | tr -d '[:space:]')" ]; then
  echo "ERROR: CHANGELOG.md section '## [${VERSION}]' is empty." >&2
  exit 1
fi

if [ -n "$NOTES_OUT" ]; then
  printf '%s\n' "$NOTES" > "$NOTES_OUT"
fi

echo "verify-release: PASS (${TAG} @ ${TAG_COMMIT}, signed by ${RELEASE_KEY}, package.json=${PKG_VERSION}, CHANGELOG section non-empty)"
