#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

exec docker compose exec -T db sh -c '
  exec /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -d DeskKit -b -r 1
' < scripts/seed-xmod-demo.sql
