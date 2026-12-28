#!/usr/bin/env bash
set -euo pipefail
base="$(cd "$(dirname "$0")/.." && pwd)"
test -f hstry/adapters/conformance.ts && test -d idid/src || exit 2
temp_home="$(mktemp -d)"
trap 'rm -rf "$temp_home"' EXIT
export HOME="$temp_home" TZ=UTC
mkdir -p results
env -i HOME="$HOME" PATH="$PATH" TZ=UTC node --no-warnings --import "$base/repro/compat.mjs" hstry/adapters/conformance.ts >results/hstry.log
(
  cd idid
  node --no-warnings --test --test-concurrency=1 --test-reporter=tap test/{antigravity,claude-code,codex,dsh,opencode,pi}.test.ts
) >results/idid.tap
(
  node --no-warnings "$base/repro/ext-test.mjs"
  for name in claude-organizations gemini-resume new-providers copilot full-resync provider-parallel backoff; do
    node --no-warnings "hstry/extension/test/$name.js"
  done
) >results/web.log
