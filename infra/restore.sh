#!/usr/bin/env bash
#
# Restores the Reimbear database from a file made by infra/backup.sh.
#
# Usage: BACKUP_IDENTITY_FILE=<identity file> infra/restore.sh <file>
#
# The identity file is the private half of the age key pair whose public half is BACKUP_RECIPIENT. Docker must
# be able to read it: with Docker Desktop or Colima, it has to be in a folder that is shared with Docker.
#
# Only an empty database is restored into: the script refuses a database that already has tables. The restore is
# one transaction, so a wrong key or a damaged file leaves the database empty.
#
# Needs: Docker with Compose, and the stack running. The tools come from the containers of the stack.

set -euo pipefail

die() {
  echo "$1" >&2
  exit 1
}

# Makes a path absolute, from the folder the script was called in.
absolute() {
  case $1 in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s\n' "$PWD/$1" ;;
  esac
}

[ $# -eq 1 ] || die 'Usage: BACKUP_IDENTITY_FILE=<identity file> infra/restore.sh <file>'
file=$(absolute "$1")
[ -f "$file" ] || die "$file does not exist."
[ -n "${BACKUP_IDENTITY_FILE:-}" ] || die 'BACKUP_IDENTITY_FILE is not set. Set it to the age identity file that matches BACKUP_RECIPIENT.'
identity=$(absolute "$BACKUP_IDENTITY_FILE")
[ -f "$identity" ] || die "$identity does not exist."

cd "$(dirname "${BASH_SOURCE[0]}")/.."

app=$(docker compose ps --quiet app)
[ -n "$app" ] || die 'The stack is not running. Start it with: docker compose up --detach'
image=$(docker inspect --format '{{.Image}}' "$app")

tables=$(docker compose exec --no-TTY db psql --username postgres --dbname reimbear --no-psqlrc --quiet \
  --tuples-only --no-align --set ON_ERROR_STOP=1 \
  --command "select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog', 'information_schema')")
[ "$tables" = 0 ] || die "The database already has $tables table(s). A backup is only restored into an empty database."

# The decryption runs in a container of its own, as the caller, so that it can read the identity file. It has no
# network, no capability and nothing to write to.
decrypt() {
  docker run --rm --interactive --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --user "$(id -u):$(id -g)" --mount "type=bind,source=$identity,target=/identity,readonly" \
    --entrypoint age "$image" --decrypt --identity /identity <"$file"
}

restore() {
  docker compose exec --no-TTY db pg_restore --username postgres --dbname reimbear --exit-on-error \
    --single-transaction
}

decrypt | restore ||
  die 'The restore failed, and the database is still empty. The identity file must match the key the backup was made for, and Docker must be able to read it.'

echo "Database restored from $file"
