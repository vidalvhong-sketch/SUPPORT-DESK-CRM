#!/usr/bin/env bash
# Local PostgreSQL 16 for tests: cluster at /tmp/sd-pg, port 55432, db sd_test
set -e
BIN=/usr/lib/postgresql/16/bin
DIR=/tmp/sd-pg
RUNAS=""
if [ "$(id -u)" = "0" ]; then id pgtest >/dev/null 2>&1 || useradd -m pgtest; RUNAS="runuser -u pgtest --"; fi
if [ ! -d "$DIR" ]; then mkdir -p $DIR && chown -R pgtest $DIR 2>/dev/null || true; $RUNAS $BIN/initdb -D $DIR -A trust -U postgres >/dev/null; fi
if ! $RUNAS $BIN/pg_ctl -D $DIR status >/dev/null 2>&1; then $RUNAS $BIN/pg_ctl -D $DIR -o "-p 55432 -k /tmp" -l $DIR/log start >/dev/null; sleep 2; fi
psql -h localhost -p 55432 -U postgres -tc "select 1 from pg_database where datname='sd_test'" | grep -q 1 || psql -h localhost -p 55432 -U postgres -c "create database sd_test" >/dev/null
echo "test db ready: postgres://postgres@localhost:55432/sd_test"
