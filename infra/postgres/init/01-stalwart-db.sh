#!/usr/bin/env bash
# Creates the dedicated role and database Stalwart uses.
#
# Two databases live on this PostgreSQL instance:
#   * samail   -> owned by Prisma (our control plane)
#   * stalwart -> owned by Stalwart itself; Prisma must never touch it.
#
# A .sh init script is used instead of .sql so the role password can come from
# STALWART_DB_PASSWORD: the development compose defaults it to "stalwart", while
# infra/scripts/setup.sh generates a random one for production. A hardcoded
# password here would silently break a fresh production volume.
set -euo pipefail

: "${STALWART_DB_PASSWORD:?STALWART_DB_PASSWORD must be set for the stalwart role}"

# Escape single quotes so the SQL literal stays valid for any password.
escaped=${STALWART_DB_PASSWORD//\'/\'\'}

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stalwart') THEN
    CREATE ROLE stalwart LOGIN PASSWORD '${escaped}';
  ELSE
    ALTER ROLE stalwart WITH LOGIN PASSWORD '${escaped}';
  END IF;
END
\$\$;

SELECT 'CREATE DATABASE stalwart OWNER stalwart'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'stalwart')\gexec

GRANT ALL PRIVILEGES ON DATABASE stalwart TO stalwart;
SQL
