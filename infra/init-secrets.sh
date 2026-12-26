#!/usr/bin/env bash
#
# Creates the secret files that the Reimbear stack reads. The content of a file that already exists is never
# changed, so the script can be run again at any time: it adds what is missing and sets the permissions again.
#
# Usage: infra/init-secrets.sh
#
# The files go to the folder ./secrets, or to the folder that SECRETS_DIR names. The folder is recorded in the
# Compose environment file (.env, or the file that COMPOSE_ENV_FILES names), where compose.yaml reads it.
#
# The files can be read by every user (mode 0444), because each container reads them as a user of its own, which
# is not their owner. What protects them is the folder, which only its owner can enter (mode 0700). The script
# closes the folder again on every run, and says so when it found it open. infra/hardening.sh fails when the
# folder is open. A copy of a single file, outside the folder, is not protected: docs/self-hosting.md tells how
# to copy the folder.
#
# Needs: the usual shell tools only (base64, cut, head, ls, od, sed, tr).

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

env_file=${COMPOSE_ENV_FILES:-.env}
case $env_file in
  *,*)
    echo 'COMPOSE_ENV_FILES names several files. Name the one to record the secrets folder in.' >&2
    exit 1
    ;;
  /*) ;;
  *) env_file=$root/$env_file ;;
esac

# The folder is chosen as Compose would choose it: the environment first, then the environment file.
recorded=''
if [ -f "$env_file" ]; then
  recorded=$(sed -n 's/^SECRETS_DIR=//p' "$env_file" | tail -n 1 | tr -d "\"'")
fi
folder=${SECRETS_DIR:-${recorded:-./secrets}}
case $folder in
  /*) path=$folder ;;
  *) path=$root/${folder#./} ;;
esac

# Prints the given number of random bytes in hexadecimal.
random_hex() {
  od -A n -t x1 -N "$1" /dev/urandom | tr -d ' \n'
  echo
}

# Prints 32 random bytes in base64.
random_key() { head -c 32 /dev/urandom | base64; }

database_url() { printf 'postgres://%s:%s@db:5432/reimbear\n' "$1" "$2"; }

# Prints the part of the mode of a file or folder that is about its group and about other users, as ls shows it:
# "------" when neither can do anything with it.
access_of_others() {
  # shellcheck disable=SC2012 # Only the mode is read, never the name.
  ls -ldL "$1" | cut -c5-10
}

# Creates the named secret file from the output of the command that follows the name, unless the file exists. A
# file that exists keeps its content. It is made readable again if it is not, as a copy that was protected and
# then put back: the containers could not read it.
secret() {
  local name=$1
  shift
  if [ -e "$path/$name" ]; then
    case $(access_of_others "$path/$name") in
      r??r??) ;;
      *) chmod a+r "$path/$name" ;;
    esac
    echo "kept     $folder/$name"
    return
  fi
  (umask 077 && "$@" >"$path/$name.new")
  chmod 444 "$path/$name.new"
  mv "$path/$name.new" "$path/$name"
  echo "created  $folder/$name"
}

# The folder is what protects the files: nobody but its owner may enter it. It is worth a warning when it was
# open while it held files.
was_open=false
if [ -d "$path" ] && [ -n "$(ls -A "$path")" ] && [ "$(access_of_others "$path")" != '------' ]; then was_open=true; fi
mkdir -p "$path"
chmod 700 "$path"

# The key that encrypts sensitive fields.
secret secret_key random_key

# The token asked for once, when the first company is created.
secret setup_token random_hex 24

# The PostgreSQL superuser, which owns the schema and makes the backups.
secret postgres_password random_hex 24
secret owner_database_url database_url postgres "$(cat "$path/postgres_password")"

# The roles the application works with, each with its own password. The application creates them at start.
secret database_url database_url reimbear_app "$(random_hex 24)"
secret auth_database_url database_url reimbear_auth "$(random_hex 24)"
secret jobs_database_url database_url reimbear_jobs "$(random_hex 24)"

# The mail server cannot be made up: this is the one file to edit by hand, so its owner may write to it.
email_is_set_up=true
if [ ! -e "$path/smtp_url" ]; then email_is_set_up=false; fi
secret smtp_url echo 'smtp://localhost:25'
if [ "$email_is_set_up" = false ]; then
  chmod 644 "$path/smtp_url"
  echo
  echo "Email is not set up yet: write the address of your mail server in $folder/smtp_url,"
  echo 'for example smtps://user:password@smtp.example.com:465'
fi

if [ -z "$recorded" ]; then
  {
    echo
    echo '# The folder that holds the secret files. Added by infra/init-secrets.sh.'
    echo "SECRETS_DIR=$folder"
  } >>"$env_file"
  echo
  echo "recorded SECRETS_DIR=$folder in ${env_file#"$root"/}"
fi

echo
if [ "$was_open" = true ]; then
  {
    echo "WARNING: other users of this machine could enter $folder"
    echo 'and read the secret files. The folder is closed again. If someone you do not'
    echo 'trust has an account on this machine, treat the secrets as known to them.'
    echo
  } >&2
fi
echo "The folder $folder is closed: only you can enter it."
echo 'Keep it that way: the files in it can be read by every user, because the'
echo 'containers read them as users of their own. A copy of a file outside this'
echo 'folder is not protected. To copy the folder safely, see "Copy the secrets'
echo 'folder" in docs/self-hosting.md.'
