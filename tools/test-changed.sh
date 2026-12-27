#!/usr/bin/env bash
# Lint and test the apps that differ from main, committed or not: `make test-changed`. Where only test files changed, only those run.
set -euo pipefail
cd "$(dirname "$0")/.."

main=$(git rev-parse --verify --quiet refs/remotes/origin/main || git rev-parse --verify --quiet refs/heads/main || echo HEAD)
changed=$( { git diff --name-only --diff-filter=d "$(git merge-base "$main" HEAD)"; git ls-files --others --exclude-standard; } | sort -u)
# A deleted file changes an app too, but cannot be run
touched=$( { git diff --name-only "$(git merge-base "$main" HEAD)"; echo "$changed"; } | sort -u)
targets=()

for pair in core:api-core mcp:mcp-server backend:api-inference model-server:model-server; do
  name=${pair%%:*} folder=apps/${pair#*:}
  files=$(grep "^$folder/" <<<"$touched" | grep -v '\.md$' || true)
  [[ -n $files ]] || continue
  targets+=("$name-lint")
  if grep -qvE '/src/tests/test_[^/]*\.py$' <<<"$files"; then
    targets+=("$name-test")
  else
    tests=$(grep -E "^$folder/src/tests/test_[^/]*\.py$" <<<"$changed" | sed "s#^$folder/##" || true)
    [[ -z $tests ]] || (cd "$folder" && echo "$folder: $(wc -l <<<"$tests") changed test files" && xargs uv run --frozen pytest -q <<<"$tests")
  fi
done
# The two GPU images share PyTorch only while both apps lock the same one
[[ -z $(grep -E '^apps/(api-inference/|model-server/|pylock\.gpu)' <<<"$touched" || true) ]] || targets+=(gpu-lock-check)
# Not with grep -q behind a pipe: it stops at the first match, and pipefail then takes a long list for no match
files=$(grep '^apps/web/' <<<"$touched" | grep -v '\.md$' || true)
[[ -z $files ]] || targets+=(frontend-lint frontend-typecheck frontend-test)

if [[ ${#targets[@]} == 0 ]]; then echo "Nothing left to check."; exit; fi
echo "Checking: ${targets[*]}"
exec "${MAKE:-make}" --no-print-directory --output-sync=target --keep-going -j "${targets[@]}"
