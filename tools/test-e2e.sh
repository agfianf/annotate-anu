#!/usr/bin/env bash
# The browser tests on a disposable stack that is there only for them: `make test-e2e`. The arguments go to each script, such as --workers 4, --read-only or --only undo.
set -uo pipefail
cd "$(dirname "$0")/../apps/web"

# Otherwise Ctrl+C ends only the script that runs, and the next one starts
trap 'exit 130' INT

failed=0
# These need no stack: they show parts of the app with the answers of the API made up. --only names a test of the scripts below
if [[ " $* " != *" --only "* ]]; then
  echo "== browser-regressions"
  bun tests/browser-regressions.mjs || failed=1
fi

trap 'tests/stack.sh down' EXIT
tests/stack.sh up || exit 1

# One after the other: the annotation tests change the numbers that the pages show, those of the sets add tasks, and those of the overview save boards
for script in page-journeys annotation-page $([[ " $* " == *" --read-only "* ]] || echo annotation-ai annotation-set overview-board); do
  echo "== $script"
  # The ports are those of stack.sh
  bun "tests/$script.mjs" --base "http://localhost:${E2E_WEB_PORT:-28743}" --api "http://localhost:${E2E_API_PORT:-28753}" "$@" || failed=1
done
exit "$failed"
