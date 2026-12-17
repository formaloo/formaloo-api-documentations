#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")" && pwd)
SPEC_DIR="$ROOT_DIR/spec"
HTML_DIR="$ROOT_DIR/html"
ARTIFACTS_DIR="$ROOT_DIR/artifacts"
INTERMEDIATE_DIR="$ARTIFACTS_DIR/intermediate"
VALIDATION_DIR="$ARTIFACTS_DIR/validation"
RELEASE_DIR="$ARTIFACTS_DIR/release"

STAGING_DOCS=${STAGING_DOCS:-false}
PUBLIC_API_URL=${PUBLIC_API_URL:-}

if [[ -n "${TOOLS_DIR:-}" ]]; then
  TOOL_BIN="$TOOLS_DIR"
elif [[ -d "/tooling/node_modules/.bin" ]]; then
  TOOL_BIN="/tooling/node_modules/.bin"
else
  TOOL_BIN="$ROOT_DIR/node_modules/.bin"
fi

REDOCLY_BIN="$TOOL_BIN/redocly"
OPENAPI_MERGE_BIN="$TOOL_BIN/openapi-merge-cli"

if [[ ! -x "$REDOCLY_BIN" || ! -x "$OPENAPI_MERGE_BIN" ]]; then
  echo "Missing required tooling. Run 'npm ci' or build through Docker first." >&2
  exit 1
fi

mkdir -p "$HTML_DIR" "$INTERMEDIATE_DIR" "$VALIDATION_DIR" "$RELEASE_DIR"
find "$HTML_DIR" -mindepth 1 -maxdepth 1 ! -name assets ! -name source-openapi-issues-for-mcp.md -exec rm -rf {} +
rm -rf "$INTERMEDIATE_DIR"/* "$VALIDATION_DIR"/* "$RELEASE_DIR"/*
rm -f "$ROOT_DIR/openapi-v3.0.yaml" "$ROOT_DIR/openapi-v3.0.mcp.yaml"

echo "Fetching upstream specifications..."
node "$ROOT_DIR/scripts/fetch-specs.mjs"
# On the specs as the services publish them, before this build changes anything.
# Reports every service (artifacts/validation/openapi-standard.md); fails only for a spec
# passed in by a service's pull-request check (standards/openapi/README.md).
echo "Checking source specifications against the Formaloo API spec standard..."
node "$ROOT_DIR/standards/openapi/check.mjs" docs-build --spec-dir "$SPEC_DIR"
echo "Stripping PUT operations from source specifications..."
node "$ROOT_DIR/scripts/strip-put-operations.mjs"

bundle_spec() {
  local input_file="$1"
  local output_file="$2"

  if [[ -s "$input_file" ]]; then
    "$REDOCLY_BIN" bundle "$input_file" --output "$output_file"
  else
    echo "Skipping missing spec: $input_file"
  fi
}

echo "Bundling service specifications..."
bundle_spec "$SPEC_DIR/icas.yaml" "$SPEC_DIR/icas-bundled.json"
bundle_spec "$SPEC_DIR/formz.yaml" "$SPEC_DIR/formz-bundled.json"
bundle_spec "$SPEC_DIR/formz-mcp.yaml" "$SPEC_DIR/formz-mcp-bundled.json"
bundle_spec "$SPEC_DIR/authentication.yaml" "$SPEC_DIR/authentication-bundled.json"
bundle_spec "$SPEC_DIR/storage.yaml" "$SPEC_DIR/storage-bundled.json"
bundle_spec "$SPEC_DIR/ai.yaml" "$SPEC_DIR/ai-bundled.json"
bundle_spec "$SPEC_DIR/agent-builder.yaml" "$SPEC_DIR/agent-builder-bundled.json"
bundle_spec "$SPEC_DIR/v3.0.yaml" "$SPEC_DIR/v3.0-bundled.json"

echo "Preserving public source security schemes and inheritance..."
node "$ROOT_DIR/scripts/merge-security-provenance.mjs" "$SPEC_DIR/openapi-merge-v3.0.json"

echo "Merging public specification shell..."
"$OPENAPI_MERGE_BIN" --config "$SPEC_DIR/openapi-merge-v3.0.json"

echo "Normalizing public contract..."
if [[ -z "$PUBLIC_API_URL" ]]; then
  if [[ "$STAGING_DOCS" == "true" ]]; then
    PUBLIC_API_URL="https://api.staging.formaloo.com"
  else
    PUBLIC_API_URL="https://api.formaloo.me"
  fi
fi
PUBLIC_API_URL="$PUBLIC_API_URL" STAGING_DOCS="$STAGING_DOCS" node "$ROOT_DIR/scripts/normalize-openapi.mjs"

echo "Rendering final YAML artifact..."
"$REDOCLY_BIN" bundle "$INTERMEDIATE_DIR/openapi-public.normalized.json" --output "$ROOT_DIR/openapi-v3.0.yaml"

echo "Preserving MCP source security schemes and inheritance..."
node "$ROOT_DIR/scripts/merge-security-provenance.mjs" "$SPEC_DIR/openapi-merge-mcp.json"

echo "Merging MCP specification shell..."
"$OPENAPI_MERGE_BIN" --config "$SPEC_DIR/openapi-merge-mcp.json"

echo "Backfilling required MCP operations missing from the mcp-1.0 contract..."
node "$ROOT_DIR/scripts/backfill-mcp-operations.mjs"

echo "Normalizing MCP source contract..."
PUBLIC_API_URL="$PUBLIC_API_URL" STAGING_DOCS="$STAGING_DOCS" \
  RAW_SPEC_NAME="openapi-merged.mcp.raw.json" \
  NORMALIZED_SPEC_NAME="openapi-mcp-source.normalized.json" \
  node "$ROOT_DIR/scripts/normalize-openapi.mjs"

echo "Rendering MCP YAML artifact..."
node "$ROOT_DIR/scripts/build-mcp-openapi.mjs"
node "$ROOT_DIR/scripts/prune-unused-mcp-schemas.mjs" "$INTERMEDIATE_DIR/openapi-mcp.filtered.json"
node "$ROOT_DIR/scripts/validate-mcp-openapi.mjs" "$INTERMEDIATE_DIR/openapi-mcp.filtered.json"
"$REDOCLY_BIN" bundle "$INTERMEDIATE_DIR/openapi-mcp.filtered.json" --output "$ROOT_DIR/openapi-v3.0.mcp.yaml"

echo "Validating generated public contract..."
node "$ROOT_DIR/scripts/validate-openapi.mjs"
node "$ROOT_DIR/scripts/validate-integration-mappings.mjs"
echo "Linting generated contracts..."
"$REDOCLY_BIN" lint "$ROOT_DIR/openapi-v3.0.yaml" "$ROOT_DIR/openapi-v3.0.mcp.yaml" | tee "$VALIDATION_DIR/redocly-lint.txt"

echo "Building HTML documentation..."
NODE_MODULES_DIR="$(cd "$(dirname "$TOOL_BIN")/.." && pwd)"
SCALAR_STANDALONE="$NODE_MODULES_DIR/@scalar/api-reference/dist/browser/standalone.js"
if [[ ! -f "$SCALAR_STANDALONE" && -f "$ROOT_DIR/node_modules/@scalar/api-reference/dist/browser/standalone.js" ]]; then
  SCALAR_STANDALONE="$ROOT_DIR/node_modules/@scalar/api-reference/dist/browser/standalone.js"
fi
if [[ ! -f "$SCALAR_STANDALONE" ]]; then
  echo "Missing @scalar/api-reference browser bundle. Run 'npm ci' or build through Docker first." >&2
  exit 1
fi
mkdir -p "$HTML_DIR/assets"
cp "$ROOT_DIR/scripts/scalar-reference.html" "$HTML_DIR/index.html"
cp "$SCALAR_STANDALONE" "$HTML_DIR/assets/scalar-api-reference.js"
cp "$ROOT_DIR/openapi-v3.0.yaml" "$HTML_DIR/openapi-v3.0.yaml"
cp "$ROOT_DIR/openapi-v3.0.mcp.yaml" "$HTML_DIR/openapi-v3.0.mcp.yaml"
cp -R "$ROOT_DIR/assets/." "$HTML_DIR/assets/"

echo "Packaging release artifacts..."
cp "$ROOT_DIR/openapi-v3.0.yaml" "$RELEASE_DIR/openapi-v3.0.yaml"
cp "$ROOT_DIR/openapi-v3.0.mcp.yaml" "$RELEASE_DIR/openapi-v3.0.mcp.yaml"
tar -czf "$RELEASE_DIR/html-docs.tar.gz" -C "$ROOT_DIR" html

echo "Build complete."
