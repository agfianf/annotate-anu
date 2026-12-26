#!/usr/bin/env bash
# A disposable copy of the app: a database seeded by apps/api-core/bench/seed_realistic.py, api-core and the web app, all on 127.0.0.1 and away from the ports of the development stack. The browser tests write to it and delete from it, so never point them at a stack somebody works in.
#
#   apps/web/tests/stack.sh up      start it with fresh data and a production build of the web app, for the browser tests
#   apps/web/tests/stack.sh dev     the same with less data, reloading when the code changes, until Ctrl+C (ports 28744 and 28754)
#   apps/web/tests/stack.sh down    stop the one of `up` and delete its data
#
# It needs the test database (`make test-db-up`), and the installed packages of apps/api-core and apps/web. There is no SAM3, model server, worker or Redis in it. Sign in as admin@example.com with the password Bench-pass-2026!
set -euo pipefail

mode=${1:-}
web=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
core=$(cd "$web/../api-core" && pwd)
if [[ $mode == dev ]]; then web_port=${E2E_WEB_PORT:-28744} api_port=${E2E_API_PORT:-28754}
else web_port=${E2E_WEB_PORT:-28743} api_port=${E2E_API_PORT:-28753}; fi
work=${TMPDIR:-/tmp}/annotateanu-$(id -u)-$api_port
server=${TEST_DATABASE_SERVER:-annotateanu_test:annotateanu_test@127.0.0.1:18715}
database=e2e_$api_port

sql() { "$core/.venv/bin/python" - "$@" <<PY
import sys, psycopg
with psycopg.connect("postgresql://$server/postgres", autocommit=True, connect_timeout=5) as connection:
    for statement in sys.argv[1:]:
        connection.execute(statement)
PY
}

is_ours() { # name; the number of a process that ended may belong to another program by now
  [[ -f $work/$1.pid ]] && tr '\0' ' ' 2>/dev/null <"/proc/$(cat "$work/$1.pid")/cmdline" | grep -q -- "--port $([[ $1 == api ]] && echo "$api_port" || echo "$web_port") "
}

down() {
  local name group groups=()
  # Each service leads a process group of its own, so its children stop with it
  for name in api web; do if is_ours "$name"; then groups+=("-$(cat "$work/$name.pid")"); fi; done
  for group in "${groups[@]}"; do kill -- "$group" 2>/dev/null || true; done
  # Their ports have to be free for the next start, and nobody knows them any more once $work is gone
  for group in "${groups[@]}"; do
    for _ in $(seq 50); do kill -0 -- "$group" 2>/dev/null || continue 2; sleep 0.1; done
    kill -KILL -- "$group" 2>/dev/null || true
  done
  sql "DROP DATABASE IF EXISTS $database WITH (FORCE)" 2>/dev/null || true
  rm -rf -- "$work"
}

service() { # name, folder, command...
  local name=$1 folder=$2; shift 2
  # Bun and uvicorn keep no terminal, so Ctrl+C reaches only this script, which then stops them
  (cd "$folder" && exec setsid "$@" </dev/null >"$work/$name.log" 2>&1) & echo $! >"$work/$name.pid"
}

answers() { # name, address
  for _ in $(seq 150); do
    curl -fsS -o /dev/null --max-time 2 "$2" 2>/dev/null && return
    sleep 0.2
  done
  echo "The $1 did not start. Its log ends with:" >&2
  tail -n 20 "$work/$1.log" >&2
  down
  exit 1
}

up() {
  down
  for port in "$web_port" "$api_port"; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "Port $port is taken by another program." >&2; exit 1; fi
  done
  mkdir -p "$work"/{share,cache,exports}
  sql "CREATE DATABASE $database" 2>"$work/database.log" || { tail -n 1 "$work/database.log" >&2; echo "The test database does not answer: run make test-db-up first." >&2; exit 1; }

  export DATABASE_URL=postgresql+asyncpg://$server/$database DATABASE_URL_SYNC=postgresql+psycopg://$server/$database
  export SHARE_ROOT=$work/share SHARE_THUMBNAIL_CACHE_DIR=$work/cache EXPORT_ROOT=$work/exports
  export JWT_SECRET_KEY=only-for-the-disposable-stack-on-this-machine CORS_ORIGINS="[\"http://localhost:$web_port\"]" BCRYPT_ROUNDS=4
  # Nothing listens on port 1: a job that is queued here must not reach the worker of the development stack
  export REDIS_URL=redis://127.0.0.1:1/0 CELERY_BROKER_URL=redis://127.0.0.1:1/0 CELERY_RESULT_BACKEND=redis://127.0.0.1:1/0
  export SAM3_API_URL=http://127.0.0.1:1 MODEL_SERVER_URL=http://127.0.0.1:1
  export VITE_CORE_API_URL=http://localhost:$api_port VITE_SAM3_API_URL=${VITE_SAM3_API_URL:-http://localhost:1}

  local build=
  if [[ $mode == up ]]; then
    (cd "$web" && bun --bun vite build --outDir "$work/dist" --emptyOutDir --logLevel error) & build=$!
  fi
  (cd "$core/src" && ../.venv/bin/alembic upgrade head >"$work/migrate.log" 2>&1) || { tail -n 20 "$work/migrate.log" >&2; exit 1; }
  (cd "$core" && PYTHONPATH=src .venv/bin/python bench/seed_realistic.py $([[ $mode == dev ]] && echo --images 1000 --unique-images 20))
  [[ -z $build ]] || wait "$build"

  if [[ $mode == dev ]]; then
    service api "$core/src" ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$api_port" --reload
    service web "$web" bun --bun vite --host localhost --port "$web_port" --strictPort
  else
    service api "$core/src" ../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$api_port" --workers "${E2E_API_WORKERS:-4}" --log-level warning
    service web "$web" bun --bun vite preview --host localhost --port "$web_port" --strictPort --outDir "$work/dist"
  fi
  answers api "http://localhost:$api_port/health"
  answers web "http://localhost:$web_port/"
  echo "Ready: http://localhost:$web_port (API http://localhost:$api_port, logs in $work)"
}

case $mode in
  up) up ;;
  down) down ;;
  dev)
    trap 'kill "${log:-}" 2>/dev/null || true; down; exit 0' INT TERM HUP
    up
    tail -n +1 -f "$work/api.log" "$work/web.log" & log=$!
    wait "$log" ;;
  *) sed -n '2,8s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; exit 1 ;;
esac
