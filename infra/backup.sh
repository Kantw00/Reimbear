#!/usr/bin/env bash
#
# Backs up the Reimbear database to an encrypted file.
#
# Usage: infra/backup.sh <file>
#
# The database is dumped as the PostgreSQL superuser: row-level security is forced on every table, so no other
# role can read all of it. The dump is encrypted with age for the public key in BACKUP_RECIPIENT, which is read
# from the environment or from the Compose environment file (.env). Only the matching identity file, which must
# not be kept on this server, can decrypt the backup.
#
# The backup holds the database only. It never holds the secret files: keep a copy of them elsewhere, apart from
# the backups, because the secret key is what makes a stolen backup useless.
#
# Needs: Docker with Compose, and the stack running. The tools come from the containers of the stack.

set -euo pipefail

die() {
  echo "$1" >&2
  exit 1
}

[ $# -eq 1 ] || die 'Usage: infra/backup.sh <file>'
file=$1

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
case $file in
  /*) ;;
  *) file=$PWD/$file ;;
esac
cd "$root"

[ ! -e "$file" ] || die "$file already exists. A backup is never written over another file."
[ -d "$(dirname "$file")" ] || die "The folder $(dirname "$file") does not exist."

recipient=${BACKUP_RECIPIENT:-}
env_file=${COMPOSE_ENV_FILES:-.env}
if [ -z "$recipient" ] && [ -f "$env_file" ]; then
  recipient=$(sed -n 's/^BACKUP_RECIPIENT=//p' "$env_file" | tail -n 1 | tr -d "\"'")
fi
[ -n "$recipient" ] || die 'BACKUP_RECIPIENT is not set. Set it in .env to the age public key that backups are encrypted for.'

app=$(docker compose ps --quiet app)
[ -n "$app" ] || die 'The stack is not running. Start it with: docker compose up --detach'
image=$(docker inspect --format '{{.Image}}' "$app")

# Removes the unfinished file when the backup fails, so that a partial backup is never mistaken for a good one.
trap 'rm -f "$file.partial"' EXIT

# The encryption runs in a container of its own, which has no network, no capability and nothing to write to.
(
  umask 077
  docker compose exec --no-TTY db pg_dump --username postgres --dbname reimbear --format custom |
    docker run --rm --interactive --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
      --user 65534:65534 --entrypoint age "$image" --encrypt --recipient "$recipient" >"$file.partial"
)

[ "$(head -c 21 "$file.partial")" = 'age-encryption.org/v1' ] || die 'The backup failed: the file is not encrypted.'
mv "$file.partial" "$file"
echo "Backup written to $file"
