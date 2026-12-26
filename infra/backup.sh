#!/usr/bin/env bash
#
# Backs up the Reimbear database and the files that people stored, each to an encrypted file.
#
# Usage: infra/backup.sh <file>
#
# It writes four files, which must be kept together:
#
#   <file>             the database
#   <file>.files       the files of the volume, as an archive
#   <file>.mac         authenticates the database
#   <file>.files.mac   authenticates the files, and ties them to this copy of the database
#
# The database is dumped as the PostgreSQL superuser: row-level security is forced on every table, so no other
# role can read all of it. The files are archived after it, so that every row of the dump has its file. Both are
# encrypted with age for the public key in BACKUP_RECIPIENT, which is read from the environment or from the Compose
# environment file (.env). Only the matching identity file, which must not be kept on this server, can decrypt them.
#
# Encryption alone does not authenticate: whoever has the public key can make a file that decrypts. The MACs are made
# with a key derived from the secret key of this installation, and infra/restore.sh refuses a backup without them.
#
# Other users may be able to write to the folder of the backups. The script never writes through a link that is there:
# it fills new files in a private folder that it makes beside the backup, then moves them to their names.
#
# The backup never holds the secret files: keep a copy of them elsewhere, apart from the backups, because the secret
# key is what makes a stolen backup useless.
#
# Needs: Docker with Compose, and the stack running. The tools come from the image and the containers of the stack.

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

# A symbolic link counts as a file that exists, also when it leads nowhere.
refuse_existing() {
  local existing
  for existing in "$file" "$file.mac" "$file.files" "$file.files.mac"; do
    if [ -e "$existing" ] || [ -L "$existing" ]; then
      die "$existing already exists. A backup is never written over another file."
    fi
  done
}
refuse_existing
[ -d "$(dirname "$file")" ] || die "The folder $(dirname "$file") does not exist."

# Prints a setting as Compose would read it: from the environment first, then from the Compose environment file.
setting() {
  local env_file=${COMPOSE_ENV_FILES:-.env}
  if [ -n "${!1:-}" ]; then
    printf '%s\n' "${!1}"
  elif [ -f "$env_file" ]; then
    sed -n "s/^$1=//p" "$env_file" | tail -n 1 | tr -d "\"'"
  fi
}

recipient=$(setting BACKUP_RECIPIENT)
[ -n "$recipient" ] || die 'BACKUP_RECIPIENT is not set. Set it in .env to the age public key that backups are encrypted for.'

secrets=$(setting SECRETS_DIR)
secrets=${secrets:-secrets}
case $secrets in
  /*) ;;
  *) secrets=$root/${secrets#./} ;;
esac
[ -f "$secrets/secret_key" ] || die "$secrets/secret_key does not exist. It is the key that authenticates the backup."

[ -n "$(docker compose ps --quiet app)" ] ||
  die 'The stack is not running. Start it with: docker compose up --detach'
# The image is found by its name, not by the identifier that the running container has: a build that changes nothing
# gives the name to a new image, and Docker may then forget the old one while the container goes on.
image=$(setting REIMBEAR_IMAGE)
image=${image:-reimbear:local}
docker image inspect "$image" >/dev/null 2>&1 ||
  die "The image $image does not exist. Build it with this command: docker compose build"

# Each tool runs in a container of its own, which has no network, no capability and nothing to write to.
isolated() { docker run --rm --interactive --network none --read-only --cap-drop ALL --security-opt no-new-privileges "$@"; }

encrypt() { isolated --user 65534:65534 --entrypoint age "$image" --encrypt --recipient "$recipient"; }

# The secret key is given as a file, so that it is in no argument and in no variable. The container runs as the caller.
authenticate() {
  isolated --user "$(id -u):$(id -g)" --env SECRET_KEY_FILE=/run/secrets/secret_key \
    --mount "type=bind,source=$secrets/secret_key,target=/run/secrets/secret_key,readonly" \
    --entrypoint node "$image" dist/cli/backup-mac.js "$@"
}

dump_database() { docker compose exec --no-TTY db pg_dump --username postgres --dbname reimbear --format custom; }

# Archives the files as they are stored, encrypted already. A stored file never changes. One that is still being written
# is left out: the dump has no row for it. One that is removed meanwhile is no error: its row went a week before.
archive_files() {
  # shellcheck disable=SC2016 # The variables belong to the shell of the container.
  docker compose exec --no-TTY app sh -c '
    cd "$FILES_DIR" || exit 1
    exec 3>&1
    said=$(tar -cf - --exclude "*.partial" --exclude ".probe-*" --exclude ".restoring" . 2>&1 >&3) && exit 0
    problems=$(printf "%s\n" "$said" |
      grep -v -e ": No such file or directory$" -e "error exit delayed from previous errors$") || exit 0
    printf "%s\n" "$problems" >&2
    exit 1
  ' </dev/null
}

# The unfinished files are in a folder that only the caller can enter, whose name cannot be guessed. It is beside the
# backup, so that moving them is only a change of name. It is removed when the backup fails, so that a partial backup
# is never mistaken for a good one.
work=$(mktemp -d "$(dirname "$file")/.reimbear-backup.XXXXXX")
trap 'rm -rf "$work"' EXIT

# The files are created here and stay open: with noclobber, a file or a link that is already there is refused. From
# then on, nothing that happens to the names in the folder of the backups changes where the bytes go.
#
# The MACs and the SHA-256 are those of the bytes as they leave the encryption, not of the files, which someone else
# might reach.
(
  umask 077
  set -o noclobber
  exec 3>"$work/database" 4>"$work/database.mac" 5>"$work/files" 6>"$work/files.mac"
  # Two lines: the MAC, then the SHA-256.
  proof=$(dump_database | encrypt | tee /dev/fd/3 | authenticate --sha256)
  printf '%s\n' "${proof%%$'\n'*}" >&4
  archive_files | encrypt | tee /dev/fd/5 | authenticate --dump "${proof##*$'\n'}" >&6
)

for part in database files; do
  [ "$(head -c 21 "$work/$part")" = 'age-encryption.org/v1' ] || die 'The backup failed: a file is not encrypted.'
done
# The names may have been taken since the start.
refuse_existing
# The backup gets its name last, so that a file with that name always has the three others.
mv "$work/files.mac" "$file.files.mac"
mv "$work/files" "$file.files"
mv "$work/database.mac" "$file.mac"
mv "$work/database" "$file"
echo "Backup written to $file and $file.files"
echo "Keep $file.mac and $file.files.mac with them: a backup is restored only with the files that authenticate it."
