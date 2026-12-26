#!/usr/bin/env bash
#
# Creates the role that owns the Reimbear database, and gives it the database. The migrations connect as this role.
#
# The database container runs this file once, when its data folder is empty: compose.yaml mounts it in
# /docker-entrypoint-initdb.d. At that moment the server listens on its local socket only.
#
# The owner is not a superuser and cannot bypass row-level security. It may create roles, because the migrations
# create those of the application. Its password is read inside psql, so that it is in no argument and in no variable of
# the environment, and the statement that holds it is kept out of the server's log.
#
# All of it is one transaction, so the role exists only if everything succeeded. The health check of the database in
# compose.yaml relies on that: PostgreSQL does not run this file again after a first start that failed.

set -euo pipefail

[ -s /run/secrets/owner_password ] || {
  echo 'The secret file owner_password is missing or empty.' >&2
  exit 1
}

psql --username postgres --dbname reimbear --no-psqlrc --no-password --quiet --set ON_ERROR_STOP=1 <<'SQL'
\set password `cat /run/secrets/owner_password`
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
BEGIN;
CREATE ROLE reimbear_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE NOCREATEDB PASSWORD :'password';
ALTER DATABASE reimbear OWNER TO reimbear_owner;
COMMIT;
SQL
