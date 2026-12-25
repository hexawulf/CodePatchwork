#!/usr/bin/env bash
# author: 0xWulf
# description: Build and verify CodePatchwork source release archive (without dist/), CycloneDX production SBOM, and SHA256SUMS
# date modified: 2026-12-26

set -euo pipefail

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "Usage: $0 <git-ref> <label> [out-dir]" >&2
  exit 2
fi

GIT_REF="$1"
LABEL="$2"
OUT_DIR="${3:-release}"

mkdir -p "$OUT_DIR"

TAR_NAME="codepatchwork-${LABEL}.tar.gz"
SBOM_NAME="codepatchwork-${LABEL}-sbom.cdx.json"

npm sbom --omit=dev --sbom-format=cyclonedx --sbom-type=application > "${OUT_DIR}/${SBOM_NAME}"
git archive --format=tar.gz --prefix="codepatchwork-${LABEL}/" --output="${OUT_DIR}/${TAR_NAME}" "$GIT_REF"

if tar -tzf "${OUT_DIR}/${TAR_NAME}" | grep -Eq '^[^/]+/dist(/|$)'; then
  echo "ERROR: Release archive ${TAR_NAME} must not contain dist/." >&2
  exit 1
fi

(
  cd "$OUT_DIR"
  sha256sum "$TAR_NAME" "$SBOM_NAME" > SHA256SUMS
  sha256sum -c SHA256SUMS
)

echo "build-release-assets: PASS (${OUT_DIR}/${TAR_NAME}, ${OUT_DIR}/${SBOM_NAME}, ${OUT_DIR}/SHA256SUMS)"
