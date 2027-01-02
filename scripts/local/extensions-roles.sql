-- The two database roles for packages/extensions, which keeps its tables in a schema of its own, and the empty database
-- that extensions-migrate works out migrations in.
--
--   docker exec -i CONTAINER psql -X -q -U postgres -d DATABASE -v schema=... -v owner=... -v owner_password=... \
--     -v reader=... -v reader_password=... -v shadow=... < scripts/local/extensions-roles.sql
--
--   owner    owns the schema and the shadow database, and can only read the app's tables in public
--   reader   can only read, in both schemas
--   shadow   a database Prisma empties each time it's used: never one that holds anything
--
-- Run it as the superuser that applies the app's migrations, because the grants on tables made later cover only the ones
-- made by the role that ran this. It's safe to run again, and has to be after public is dropped and made again (`prisma
-- migrate reset`) or a backup from before the first run is restored: both lose the grants. On a new database server, run it
-- before restoring a later backup too: the restore fails if the roles it grants to don't exist.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;

SELECT format('CREATE ROLE %I', name) FROM (VALUES (:'owner'), (:'reader')) AS wanted (name)
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name)
\gexec
ALTER ROLE :"owner" LOGIN PASSWORD :'owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE :"reader" LOGIN PASSWORD :'reader_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE SCHEMA IF NOT EXISTS :"schema";
ALTER SCHEMA :"schema" OWNER TO :"owner";

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM :"owner", :"reader";
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"owner", :"reader";
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM :"owner", :"reader";
GRANT USAGE ON SCHEMA public TO :"owner", :"reader";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO :"owner", :"reader";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO :"owner", :"reader";

GRANT USAGE ON SCHEMA :"schema" TO :"reader";
GRANT SELECT ON ALL TABLES IN SCHEMA :"schema" TO :"reader";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA :"schema" GRANT SELECT ON TABLES TO :"reader";
COMMIT;

SELECT format('CREATE DATABASE %I OWNER %I', :'shadow', :'owner')
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'shadow')
\gexec
