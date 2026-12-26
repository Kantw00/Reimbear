#!/usr/bin/env bash
#
# Tests the Docker installation from nothing: creates secrets, starts the stack, waits for the application behind
# the proxy over HTTPS, writes a marker row, backs the database up, destroys every volume, starts again, restores
# and looks for the marker.
#
# Usage: infra/smoke.sh
#
# The test has its own Compose project (reimbear-infra-test), its own ports (18080 and 18443), its own network
# range and its own scratch folder (.smoke). The folder is inside the repository because some Docker machines can
# only read files from there. Containers, volumes, networks and the scratch folder are removed at the end, also
# when the test fails.
#
# Needs: Docker with Compose, and curl.

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

scratch=.smoke
url=https://localhost:18443

# Nothing comes from the environment of the caller or from a local .env file.
unset COMPOSE_FILE COMPOSE_PROFILES MAIL_FROM SIGNUPS LOG_LEVEL TRUSTED_PROXIES APP_MEMORY DB_MEMORY
unset BACKUP_RECIPIENT BACKUP_IDENTITY_FILE
export COMPOSE_PROJECT_NAME=reimbear-infra-test
export COMPOSE_ENV_FILES=$scratch/compose.env
export SECRETS_DIR=$scratch/secrets
export REIMBEAR_IMAGE=reimbear:smoke
export SITE_ADDRESS=localhost
export PUBLIC_URL=$url
export HTTP_PORT=18080
export HTTPS_PORT=18443
export EDGE_PREFIX=10.213.87

step() { printf '\n== %s\n' "$1"; }
fail() {
  echo "FAIL: $1" >&2
  exit 1
}

# Removes everything that belongs to the test project. It goes by label, so it works even when the Compose file
# cannot be read.
remove_stack() {
  local kind found
  found=$(docker ps --all --quiet --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")
  # shellcheck disable=SC2086 # One argument for each identifier.
  if [ -n "$found" ]; then docker rm --force --volumes $found >/dev/null; fi
  for kind in volume network; do
    found=$(docker "$kind" ls --quiet --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME")
    # shellcheck disable=SC2086
    if [ -n "$found" ]; then docker "$kind" rm $found >/dev/null; fi
  done
}

cleanup() {
  local status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    echo >&2
    echo 'The smoke test failed. Last lines of the logs:' >&2
    docker compose logs --no-color --tail 30 >&2 2>/dev/null || true
  fi
  remove_stack || true
  rm -rf "$scratch"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_stack() { docker compose up --detach --wait --wait-timeout 180 "$@"; }

# Runs a statement as the superuser and prints the bare result.
sql() {
  docker compose exec --no-TTY db psql --username postgres --dbname reimbear --no-psqlrc --quiet --tuples-only \
    --no-align --set ON_ERROR_STOP=1 --command "$1"
}

# The proxy signs its certificate for "localhost" with its own authority, so curl is given that authority: the
# certificate is checked, not ignored.
health() {
  docker compose exec --no-TTY proxy cat /data/caddy/pki/authorities/local/root.crt >"$scratch/root.crt" 2>/dev/null &&
    curl --silent --fail --max-time 5 --cacert "$scratch/root.crt" "$url/api/health"
}

wait_for_health() {
  local attempts=45
  while [ "$attempts" -gt 0 ]; do
    if [ "$(health)" = '{"status":"ok"}' ]; then return 0; fi
    attempts=$((attempts - 1))
    sleep 2
  done
  return 1
}

step 'Start from nothing'
remove_stack
rm -rf "$scratch"
mkdir -p "$scratch"
: >"$COMPOSE_ENV_FILES"

step 'Create the secrets'
infra/init-secrets.sh

step 'Build the image and start the stack'
start_stack --build

step 'Wait for the application behind the proxy, over HTTPS'
wait_for_health || fail "no healthy answer from $url/api/health"
echo "$url/api/health answers through the proxy, with a certificate that verifies"

step 'Write a marker row as the superuser'
marker="reimbear-smoke-$(od -A n -t x1 -N 8 /dev/urandom | tr -d ' \n')"
sql 'create table smoke_marker (value text not null)'
sql "insert into smoke_marker (value) values ('$marker')"

step 'Back up'
docker run --rm --entrypoint age-keygen "$REIMBEAR_IMAGE" >"$scratch/identity.txt" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$scratch/identity.txt")
[ -n "$recipient" ] || fail 'no backup key pair could be made'
BACKUP_RECIPIENT=$recipient infra/backup.sh "$scratch/backup.age"

step 'Check that the backup is encrypted'
[ "$(head -c 21 "$scratch/backup.age")" = 'age-encryption.org/v1' ] || fail 'the backup is not an age file'
if LC_ALL=C grep --text --quiet --fixed-strings "$marker" "$scratch/backup.age"; then
  fail 'the backup holds the marker in clear'
fi
echo 'The backup is an age file and does not hold the marker in clear'

step 'Destroy every volume and start again'
docker compose down --volumes
start_stack
wait_for_health || fail "no healthy answer from $url/api/health after the restart"
[ "$(sql "select count(*) from pg_catalog.pg_tables where tablename = 'smoke_marker'")" = 0 ] ||
  fail 'the marker table survived the destruction of the volumes'

step 'Restore'
BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$scratch/backup.age"

step 'Find the marker'
[ "$(sql 'select value from smoke_marker')" = "$marker" ] || fail 'the marker row is not in the restored database'
echo 'The marker row is back'

step 'Check that a second restore is refused'
if BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$scratch/backup.age" 2>/dev/null; then
  fail 'restore.sh accepted a database that already has tables'
fi
echo 'restore.sh refuses a database that already has tables'

printf '\nSmoke test passed.\n'
