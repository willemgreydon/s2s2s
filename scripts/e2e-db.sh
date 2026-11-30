#!/usr/bin/env bash
# Disposable PostgreSQL lifecycle for the browser test harness (EXP-04.1 P0).
#
# The e2e harness (tests/e2e/global-setup.ts) needs a Postgres cluster on :55406.
# Previously that cluster was provisioned by hand and kept disappearing between
# sessions, repeatedly deferring browser verification. This script makes the
# cluster disposable and self-provisioning:
#   - reuse an existing :55406 cluster if one is already up (never manage it);
#   - otherwise initdb + start a throwaway PG 16 cluster under $TMPDIR;
#   - on teardown, stop ONLY a cluster THIS script started (marker file).
#
# It never touches a non-loopback / production database: the port is fixed to the
# documented disposable endpoint, and migrate.ts independently refuses any reset
# against a target it cannot prove is a disposable loopback cluster.
set -euo pipefail

PORT=55406
PGDATA="${TMPDIR:-/tmp}/s2s2s-e2e-pgdata"

# Resolve the PG 16 bin dir (brew keg first, then the standard homebrew paths).
PGBIN=""
if brew_prefix="$(brew --prefix postgresql@16 2>/dev/null)"; then PGBIN="$brew_prefix/bin"; fi
if [ ! -x "$PGBIN/pg_ctl" ]; then PGBIN="/opt/homebrew/opt/postgresql@16/bin"; fi
if [ ! -x "$PGBIN/pg_ctl" ]; then PGBIN="/opt/homebrew/bin"; fi

preflight() {
  local missing=0
  for b in initdb pg_ctl pg_isready postgres psql; do
    if [ ! -x "$PGBIN/$b" ] && ! command -v "$b" >/dev/null 2>&1; then
      echo "FATAL: required binary '$b' not found (looked in $PGBIN and PATH)." >&2
      missing=1
    fi
  done
  if [ "$missing" = 1 ]; then
    echo "  Install PostgreSQL 16: brew install postgresql@16" >&2
    exit 1
  fi
}

# Ownership = the server running on $PORT is the one we initdb'd at $PGDATA.
owned() { "$PGBIN/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; }

# `next build` into the isolated .next-e2e distDir rewrites these two Next-managed
# files to reference it. Restore them so the harness leaves no churn in the tree
# (next-env.d.ts is explicitly "should not be edited"; tsconfig only gains e2e paths).
restore_next_managed() {
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git checkout -q -- next-env.d.ts tsconfig.json 2>/dev/null || true
  fi
}

up() {
  preflight
  if "$PGBIN/pg_isready" -h localhost -p "$PORT" -q 2>/dev/null; then
    if owned; then
      echo "e2e-db: disposable cluster already up on :$PORT (owned by this harness)"
    else
      echo "e2e-db: reusing existing cluster on :$PORT (foreign — not managed by this harness)"
    fi
    return 0
  fi
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    echo "e2e-db: initializing disposable cluster at $PGDATA"
    rm -rf "$PGDATA"
    "$PGBIN/initdb" -U postgres -A trust -D "$PGDATA" >/dev/null
  fi
  echo "e2e-db: starting disposable cluster on :$PORT"
  "$PGBIN/pg_ctl" -D "$PGDATA" \
    -o "-p $PORT -k /tmp -c listen_addresses=localhost" \
    -l "$PGDATA/server.log" -w start
  if ! "$PGBIN/pg_isready" -h localhost -p "$PORT" -q; then
    echo "FATAL: cluster failed readiness on :$PORT; see $PGDATA/server.log" >&2
    exit 1
  fi
  echo "e2e-db: disposable cluster ready on :$PORT (superuser 'postgres', trust auth, loopback only)"
}

down() {
  if owned; then
    echo "e2e-db: stopping disposable cluster this harness started"
    "$PGBIN/pg_ctl" -D "$PGDATA" -m fast stop >/dev/null 2>&1 || true
  else
    echo "e2e-db: cluster not owned by this harness; leaving it running"
  fi
}

case "${1:-up}" in
  up) up ;;
  down) down ;;
  run)
    up
    trap down EXIT
    shift || true
    # Run each browser project as its own invocation: global-setup drops+recreates
    # the DB per invocation, so each browser gets a FRESH, isolated database. The
    # projects share one app server + DB, so data-mutating specs run together would
    # otherwise collide across browsers (a chromium draft is visible to webkit).
    # Pass a spec path through "$@"; targeted single-project debugging: use
    # `npm run test:e2e -- --project=webkit <spec>` against an already-up cluster.
    rc=0
    for proj in chromium webkit; do
      echo "e2e: ===== project: $proj ====="
      npx playwright test --project="$proj" "$@" || rc=$?
    done
    restore_next_managed
    exit $rc
    ;;
  *) echo "usage: $0 {up|down|run [playwright args]}" >&2; exit 2 ;;
esac
