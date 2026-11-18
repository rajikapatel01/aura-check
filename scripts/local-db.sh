#!/bin/bash
# Starts the local Postgres used by `npm start`. Data is kept in data/pg, so it
# survives restarts. First run creates the database and loads the setup SQL.
set -euo pipefail
cd "$(dirname "$0")/.."

BIN="${AURA_PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
PORT="${AURA_PG_PORT:-54999}"
DIR="data/pg"
SQL="data/supabase-setup.sql"
[ -f "$SQL" ] || SQL="$(ls supabase/migrations/*.sql | tail -1)"

fresh=0
if [ ! -d "$DIR" ]; then
  "$BIN/initdb" -D "$DIR" -U "$USER" --auth=trust >/dev/null
  fresh=1
fi

if ! "$BIN/pg_isready" -h 127.0.0.1 -p "$PORT" -q; then
  "$BIN/pg_ctl" -D "$DIR" -w -l "$DIR/server.log" \
    -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start >/dev/null
fi

if [ "$fresh" = 1 ]; then
  "$BIN/createdb" -h 127.0.0.1 -p "$PORT" aura
  # Supabase has these roles and pgcrypto built in; a plain Postgres does not.
  "$BIN/psql" -h 127.0.0.1 -p "$PORT" -d aura -Xq -v ON_ERROR_STOP=1 \
    -c "create role anon; create role authenticated; create extension if not exists pgcrypto;"
  "$BIN/psql" -h 127.0.0.1 -p "$PORT" -d aura -Xq -v ON_ERROR_STOP=1 -f "$SQL"
  echo "Local database created from $SQL"
fi
echo "Local database ready on port $PORT"
