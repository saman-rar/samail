-- Creates the dedicated role and database that Stalwart Mail Server uses.
--
-- Two databases live on this one PostgreSQL instance:
--   * mailstack  -> owned by Prisma (our control plane)
--   * stalwart   -> owned by Stalwart itself; Prisma must never touch it.
--
-- The password below is a DEVELOPMENT default that matches
-- STALWART_DB_PASSWORD in infra/docker-compose.yml. For anything reachable from
-- the internet, generate a real secret (infra/scripts/setup.sh, phase 6).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stalwart') THEN
    CREATE ROLE stalwart LOGIN PASSWORD 'stalwart';
  END IF;
END
$$;

SELECT 'CREATE DATABASE stalwart OWNER stalwart'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'stalwart')\gexec

GRANT ALL PRIVILEGES ON DATABASE stalwart TO stalwart;
