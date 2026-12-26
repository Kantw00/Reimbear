#!/usr/bin/env bash
#
# Restores the Reimbear database and the stored files from the four files made by infra/backup.sh.
#
# Usage: BACKUP_IDENTITY_FILE=<identity file> infra/restore.sh [--without-files] <file>
#
# The identity file is the private half of the age key pair whose public half is BACKUP_RECIPIENT. Docker must
# be able to read it: with Docker Desktop or Colima, it has to be in a folder that is shared with Docker.
#
# The backup is <file>, <file>.files and the .mac file of each, and the installation must have the secret key it had
# when the backup was made. The restore runs as the PostgreSQL superuser, so a backup that this installation did not
# make, or whose database and files do not belong together, is refused before anything reads it, and there is no option
# to skip that check.
#
# Only an empty database and an empty volume are restored into. Everything is checked before anything is written, and the
# restore of the database is one transaction: if it fails, the database and the volume are empty again. If the script is
# interrupted, it first ends what still runs in the containers, then looks at the database: the files go only when the
# database is empty. If it is killed, a mark stays beside the files, and the next restore starts from the beginning.
#
# The restore comes before the first migration:
#
#   docker compose up --detach --wait db
#   BACKUP_IDENTITY_FILE=<identity file> infra/restore.sh <file>
#   docker compose up --detach --wait
#
# With --without-files, only the database is restored, from <file> and <file>.mac: for an installation that lost its
# database and still has its files. They are left as they are.
#
# The database may not know every file, so the clean-up of files that nobody owns is turned off, until someone has
# looked at the list that dist/cli/check-files.js gives and has confirmed it. See docs/self-hosting.md.
#
# Needs: Docker with Compose, the image of Reimbear and the database running, and room beside this folder for a copy of
# the backup.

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

with_files=true
if [ "${1:-}" = --without-files ]; then
  with_files=false
  shift
fi
[ $# -eq 1 ] && [ "${1#-}" = "$1" ] ||
  die 'Usage: BACKUP_IDENTITY_FILE=<identity file> infra/restore.sh [--without-files] <file>'
file=$(absolute "$1")
[ -f "$file" ] || die "$file does not exist."
[ -f "$file.mac" ] || die "$file.mac does not exist. A backup is restored only with the file that authenticates it."
if [ "$with_files" = true ]; then
  for part in "$file.files" "$file.files.mac"; do
    [ -f "$part" ] || die "$part does not exist. To restore the database alone, use the option --without-files."
  done
fi
[ -n "${BACKUP_IDENTITY_FILE:-}" ] || die 'BACKUP_IDENTITY_FILE is not set. Set it to the age identity file that matches BACKUP_RECIPIENT.'
identity=$(absolute "$BACKUP_IDENTITY_FILE")
[ -f "$identity" ] || die "$identity does not exist."

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

# Prints a setting as Compose would read it: from the environment first, then from the Compose environment file.
setting() {
  local env_file=${COMPOSE_ENV_FILES:-.env}
  if [ -n "${!1:-}" ]; then
    printf '%s\n' "${!1}"
  elif [ -f "$env_file" ]; then
    sed -n "s/^$1=//p" "$env_file" | tail -n 1 | tr -d "\"'"
  fi
}

secrets=$(setting SECRETS_DIR)
secrets=${secrets:-secrets}
case $secrets in
  /*) ;;
  *) secrets=$root/${secrets#./} ;;
esac
[ -f "$secrets/secret_key" ] || die "$secrets/secret_key does not exist. Put your copy of the secrets folder back first."

image=$(setting REIMBEAR_IMAGE)
image=${image:-reimbear:local}
docker image inspect "$image" >/dev/null 2>&1 ||
  die "The image $image does not exist. Build it with this command: docker compose build"

[ -n "$(docker compose ps --quiet db)" ] ||
  die 'The database is not running. Start it with this command: docker compose up --detach --wait db'

# The private folder for the copy of the backup. It is made at the start, so that a second restore sees this one.
work=$(mktemp -d "$root/.reimbear-restore.XXXXXX")
# True from the first thing that is written until the database and the files are both in.
writing=false
finish() {
  local status=$?
  trap - EXIT
  # What follows must come to its end, also when the terminal is gone or when Ctrl-C is pressed again.
  trap '' HUP INT PIPE TERM
  rm -rf "$work" || true
  if [ "$writing" = true ]; then settle >&2 || true; fi
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 141' PIPE
trap 'exit 143' TERM
echo "$$" >"$work/process"

# A restore that was killed leaves its copy of the backup behind, which takes as much room as the backup. The copy of a
# restore that still runs is in use.
for copy in "$root"/.reimbear-restore.*; do
  [ -d "$copy" ] && [ "$copy" != "$work" ] || continue
  process=$(cat "$copy/process" 2>/dev/null) || process=
  if [ -n "$process" ] && kill -0 "$process" 2>/dev/null; then
    die "Another restore seems to be running, as process $process. If that process is something else, remove the folder $copy and run this script again."
  fi
  rm -rf "$copy"
done

in_database() { docker compose exec --no-TTY db "$@"; }

# Runs a statement as the superuser and prints the bare result.
ask() {
  in_database psql --username postgres --dbname reimbear --no-psqlrc --quiet --tuples-only --no-align \
    --set ON_ERROR_STOP=1 --command "$1" </dev/null
}

count_tables() {
  ask "select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog', 'information_schema')"
}

project=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$(docker compose ps --quiet db)")

# Runs a command in a new container of the application, which has its settings and its volumes. The application itself
# does not have to run. The label tells the containers of a restore from the others.
in_application() {
  docker compose --progress quiet run --rm --no-deps --no-TTY --label "reimbear.restore=$project" app "$@"
}

# Ends what a restore still runs in the containers. That goes on when only the command here was stopped: pg_restore has
# often read the whole backup long before it ends. Fails when it is not certain that all of it has ended.
end_restore() {
  local found left attempts=10
  local ours="application_name = 'reimbear_restore'"
  while :; do
    found=$(docker ps --all --quiet --filter "label=reimbear.restore=$project") || return 1
    [ -n "$found" ] || break
    [ "$attempts" -gt 0 ] || return 1
    attempts=$((attempts - 1))
    # shellcheck disable=SC2086 # One argument for each identifier. One that is being removed already is an error.
    docker rm --force $found >/dev/null 2>&1 || sleep 1
  done
  # The program first, so that it opens no other connection. There may be none.
  in_database pkill -KILL -f application_name=reimbear_restore </dev/null >/dev/null 2>&1 || true
  # PostgreSQL waits until each connection has ended, for a minute at most. It warns about one that ended meanwhile.
  ask "select pg_terminate_backend(pid, 60000) from pg_stat_activity where $ours" >/dev/null 2>&1 || return 1
  left=$(ask "select count(*) from pg_stat_activity where $ours") || return 1
  [ "$left" = 0 ]
}

# Empties the volume of the files. The mark goes last, so that it is there as long as a part of the files is.
empty_volume() {
  # shellcheck disable=SC2016 # The variable belongs to the shell of the container.
  in_application sh -c \
    'cd "$FILES_DIR" && find . -type f ! -path ./.restoring -delete && sync && rm -f .restoring' </dev/null
}

# The mark of a restore that has not ended: the identifier of the database that it is for. If the restore is killed, the
# next one knows by it that the volume holds only a part of a backup, and that these files are nobody's.
# shellcheck disable=SC2016
mark() { in_application sh -c 'cd "$FILES_DIR" && printf "%s\n" "$1" >.restoring && sync' mark "$1" </dev/null; }
# shellcheck disable=SC2016
unmark() { in_application sh -c 'rm "$FILES_DIR/.restoring" && sync' </dev/null; }

# Decides what stays after a restore that failed or was interrupted. How the commands ended does not tell: the database
# may have been restored although the connection to it was lost. So the database itself is asked, once nothing writes to
# it any more. As long as it does not answer, nothing is removed.
settle() {
  local found
  echo 'Looking at what the restore has left. This can take a minute.'
  if ! end_restore || ! found=$(count_tables); then
    echo 'It is not known whether the database was restored, because it cannot be asked. Nothing was removed. Do not start Reimbear. When Docker and the database run again, run this script again.'
  elif [ "$found" != 0 ]; then
    if [ "$with_files" = true ]; then
      unmark || true
      echo 'The database was restored all the same, and all the files are there. Both stay: do not restore them again, and go on with the next step.'
    else
      echo 'The database was restored all the same. It stays: do not restore it again, and go on with the next step.'
    fi
  elif [ "$with_files" = false ]; then
    echo 'The database is still empty, and the files were left as they are.'
  elif empty_volume; then
    echo 'The database is still empty, and the volume of the files was emptied again.'
  else
    echo 'The database is still empty. The volume of the files could not be emptied: the next restore does it.'
  fi
}

# What a killed restore still runs could fill the database after it was found empty.
end_restore || die 'The database does not answer, or an earlier restore cannot be stopped. Nothing was restored.'

# A name that starts with a dot is not the one of a stored file.
# shellcheck disable=SC2016 # The variable belongs to the shell of the container.
stored=$(in_application sh -c '
  cd "$FILES_DIR" && [ -w . ] || exit 1
  if [ -e .restoring ]; then
    echo "part $(head -n 1 .restoring)"
  else
    find . -type f ! -name ".*" 2>/dev/null | head -n 1
  fi' </dev/null) || die 'The volume of the files cannot be used, and nothing was restored.'
cut_off=false
case $stored in 'part '*) cut_off=true ;; esac

tables=$(count_tables)
if [ "$tables" != 0 ]; then
  if [ "$cut_off" = true ]; then
    echo 'An earlier restore was cut off. If Reimbear was not started since, that restore had put in the whole database and all the files: go on with the next step. If it was started on an empty database, and nobody has used it, remove the volumes of the database and of the files, and restore again.' >&2
  fi
  die "The database already has $tables table(s). A backup is only restored into an empty database."
fi

database=$(ask 'select system_identifier from pg_catalog.pg_control_system()')
if [ "$cut_off" = true ]; then
  # The mark is of use only with the database it was made for. With another one, people may have worked with Reimbear
  # since, and stored files that no backup holds.
  [ "$stored" = "part $database" ] ||
    die "An earlier restore into another database was cut off, and nothing was restored or removed now. If nobody has used Reimbear since, the volume holds only a part of a backup: remove it with these commands, then start the database and restore again:
  docker compose down
  docker volume rm ${project}_files
If people have used Reimbear since, their files are in this volume. Keep them: remove the mark with this command, then restore the database alone, with the option --without-files:
  docker compose run --rm --no-deps app rm /data/files/.restoring"
  [ "$with_files" = true ] ||
    die 'An earlier restore was cut off, and the volume holds only a part of its files. Restore the files too, without the option --without-files: what is there is removed first.'
elif [ "$with_files" = true ] && [ -n "$stored" ]; then
  die 'The volume of the files already holds files. Files are only restored into an empty volume. To keep them and restore the database alone, use the option --without-files.'
fi

# From here on, only a copy that nobody else can reach is read. In the folder where backups lie, someone could change a
# file after it was checked and before it is restored. The copy is in this folder, because the one for temporary files
# may be too small, or in memory.
(
  umask 077
  cat "$file" >"$work/database"
  cat "$file.mac" >"$work/database.mac"
  if [ "$with_files" = true ]; then
    cat "$file.files" >"$work/files"
    cat "$file.files.mac" >"$work/files.mac"
  fi
)

# Each tool runs in a container of its own, as the caller, so that it can read the file it is given. The container has
# no network, no capability and nothing to write to.
isolated() {
  docker run --rm --interactive --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --user "$(id -u):$(id -g)" "$@"
}

# Checks a part of the backup against its MAC. The secret key is given as a file, so that it is in no argument and in no
# variable.
verify() {
  local part=$1
  shift
  isolated --env SECRET_KEY_FILE=/run/secrets/secret_key \
    --mount "type=bind,source=$secrets/secret_key,target=/run/secrets/secret_key,readonly" \
    --entrypoint node "$image" dist/cli/backup-mac.js --verify "$(cat "$work/$part.mac")" "$@" <"$work/$part"
}

decrypt() {
  isolated --mount "type=bind,source=$identity,target=/identity,readonly" \
    --entrypoint age "$image" --decrypt --identity /identity <"$work/$1"
}

# The list of what the dump holds, whose first lines say when it was made. What pg_restore leaves unread is read to
# the end, so that the whole file is decrypted once before anything is restored.
list_contents() { in_database sh -c 'pg_restore --list && cat >/dev/null'; }

# Reads the archive of the files to its end in the same way.
read_archive() { isolated --entrypoint sh "$image" -c 'tar -tf - >/dev/null && cat >/dev/null'; }

# The name of the application is how end_restore finds it.
restore_database() {
  in_database pg_restore --username postgres --dbname 'dbname=reimbear application_name=reimbear_restore' \
    --exit-on-error --single-transaction
}

# The files are on the disk before the restore of the database starts.
# shellcheck disable=SC2016 # The variable belongs to the shell of the container.
restore_files() { in_application sh -c 'cd "$FILES_DIR" && tar -xf - && cat >/dev/null && sync'; }

nothing='Nothing was restored.'
cannot_decrypt="cannot be decrypted. $nothing The identity file must match the key the backup was made for, and Docker must be able to read it."

echo 'Checking the backup'
digest=$(verify database --sha256) || die "$nothing"
if [ "$with_files" = true ]; then verify files --dump "$digest" || die "$nothing"; fi

contents=$(decrypt database | list_contents) || die "The backup $cannot_decrypt"
if [ "$with_files" = true ]; then decrypt files | read_archive || die "The archive of the files $cannot_decrypt"; fi
# A genuine backup can be an old one, which brings back the administrators and the passwords of its day.
echo "The backup is genuine. $(sed -n 's/^; *\(Archive created at .*\)$/\1/p' <<<"$contents")"

# The backup names the roles of the application, so they must exist before it is loaded.
docker compose run --rm --no-deps --no-TTY migrate node dist/migrate-main.js --roles-only </dev/null ||
  die "The roles of the application could not be created. $nothing"

if [ "$cut_off" = true ]; then
  echo 'An earlier restore was cut off: removing the files that it left'
  empty_volume || die "The volume of the files could not be emptied. $nothing"
fi

# From here on, "finish" looks at what is left.
writing=true
if [ "$with_files" = true ]; then mark "$database" || die 'The volume of the files cannot be written to.'; fi
# This comes before the first row, so that at no time the clean-up can run on what is restored.
in_application node dist/cli/check-files.js --suspend </dev/null || die 'The clean-up of the files could not be turned off.'
if [ "$with_files" = true ]; then
  decrypt files | restore_files || die 'The restore of the files failed.'
fi
decrypt database | restore_database || die 'The restore of the database failed.'
# A restored table has no statistics yet, and PostgreSQL then reads it in slow ways until it counts by itself.
ask 'analyze' || echo 'The statistics of the database could not be made. PostgreSQL makes them by itself within minutes.' >&2
if [ "$with_files" = true ]; then
  unmark || echo 'The mark of this restore could not be removed. It goes when the list of the files is confirmed.' >&2
fi
writing=false

echo "Database restored from $file"
if [ "$with_files" = true ]; then echo "Files restored from $file.files"; fi

list='docker compose exec app node dist/cli/check-files.js'
# Each file has a line, and there can be thousands: only the counts are shown. The dump of an older version may lack
# tables that the check reads. The migrations add them at the next start.
if compared=$(in_application node dist/cli/check-files.js </dev/null); then
  grep -v -E '^(missing|orphan) ' <<<"$compared"
else
  echo 'The files cannot be compared with the database before the next start.'
fi
echo 'Once Reimbear runs again, read the list of these files, then confirm it:'
echo "  $list"
echo "  $list --confirm"
