#!/usr/bin/env bash
# Prueba supabase/schema.sql y sus reglas de acceso en un PostgreSQL de prueba.
# Uso: scripts/test-sql.sh  (necesita psql y un PostgreSQL al que se pueda conectar;
# toma la conexión de las variables PG* de siempre, por ejemplo PGHOST y PGUSER)
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${NUMO_TEST_DB:-numo_test}"
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/supabase-stub.sql
# Dos veces: volver a correrlo en Supabase no tiene que fallar ni tocar los datos
PGOPTIONS="-c client_min_messages=warning" psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/schema.sql
PGOPTIONS="-c client_min_messages=warning" psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/schema.sql
status=0
for f in tests/sql/*.sql; do
  [ "$f" = tests/sql/supabase-stub.sql ] && continue
  echo "== $f"
  if ! psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ERROR/p'; then status=1; fi
  [ "${PIPESTATUS[0]}" -eq 0 ] || status=1
done
exit $status
