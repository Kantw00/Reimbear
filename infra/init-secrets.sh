#!/usr/bin/env bash
#
# Creates the secret files that the Reimbear stack reads. A file that already exists is never changed, so the
# script can be run again at any time: it only adds what is missing.
#
# Usage: infra/init-secrets.sh
#
# The files go to the folder ./secrets, or to the folder that SECRETS_DIR names. The folder is recorded in the
# Compose environment file (.env, or the file that COMPOSE_ENV_FILES names), where compose.yaml reads it.
#
# Only the owner can enter the folder. The files in it can be read by anyone who gets hold of them, because the
# containers read them as users of their own, which are not the owner. Keep them in this folder.
#
# Needs: the usual shell tools only (base64, head, od, sed, tr).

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

# Creates the named secret file from the output of the command that follows the name, unless the file exists.
secret() {
  local name=$1
  shift
  if [ -e "$path/$name" ]; then
    echo "kept     $folder/$name"
    return
  fi
  (umask 077 && "$@" >"$path/$name.new")
  chmod 444 "$path/$name.new"
  mv "$path/$name.new" "$path/$name"
  echo "created  $folder/$name"
}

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
