#!/usr/bin/env bash
# The browser tests on a disposable stack that is there only for them: `make test-e2e`. The arguments go to each script, such as --workers 4, --read-only or --only undo.
set -uo pipefail
cd "$(dirname "$0")/../apps/web"

trap 'tests/stack.sh down' EXIT
tests/stack.sh up || exit 1

failed=0
# One after the other: the annotation tests change the numbers that the pages show
for script in page-journeys annotation-page $([[ " $* " == *" --read-only "* ]] || echo annotation-ai); do
  echo "== $script"
  bun "tests/$script.mjs" "$@" || failed=1
done
exit "$failed"
