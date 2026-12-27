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
# Before it changes the mode of any file, the script checks that each one is a plain file of the user who runs it. In
# a folder that was open, someone else could have put a link in the place of a secret file.
#
# The password of the owner of the database is in two files, owner_password and owner_database_url. When only the
# address is there, the password is taken from it. When the two disagree, the script stops and changes no file.
#
# Needs: the usual shell tools only (awk, base64, cut, head, ls, od, sed, tail, tr).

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

# Prints the password that a database address holds, and nothing when it holds none. In an address, a character can be
# written in its percent form.
password_of_url() {
  local encoded
  encoded=$(sed -n -E '1s#^postgres(ql)?://[^:/@]*:([^/@]*)@.*$#\2#p' "$1")
  encoded=${encoded//\\/\\\\}
  printf '%b\n' "${encoded//%/\\x}"
}

# Prints the part of the mode of a file or folder that is about its group and about other users, as ls shows it:
# "------" when neither can do anything with it. A capital S or T is a bit that a folder takes over from the one above, and
# lets nobody in.
access_of_others() {
  # shellcheck disable=SC2012 # Only the mode is read, never the name.
  ls -ldL "$1" | cut -c5-10 | tr ST -
}

# The secret files, in the order in which they are created. The last two are never created: they hold the keys that
# receipts are read with and distances measured with, and are there only when the operator gives one key to the whole
# installation.
names=(secret_key setup_token postgres_password owner_password owner_database_url database_url auth_database_url
  jobs_database_url smtp_url reading_api_key maps_api_key)

# The named entry is a regular file of the current user, with no other name on the disk. A symbolic link is refused
# whatever it leads to.
is_plain_file() {
  local entry=$path/$1 links
  [ ! -L "$entry" ] && [ -f "$entry" ] && [ -O "$entry" ] || return 1
  # shellcheck disable=SC2012 # Only the number of links is read, which comes before the name.
  links=$(ls -ld "$entry" | awk 'NR == 1 { print $2 }')
  [ "$links" = 1 ]
}

# Keeps the content of the named secret file, which exists. The file is made readable again if it is not, as a copy that
# was protected and then put back: the containers could not read it.
keep() {
  case $(access_of_others "$path/$1") in
    r??r??) ;;
    *) chmod a+r "$path/$1" ;;
  esac
  echo "kept     $folder/$1"
}

# Creates the named secret file from the output of the command that follows the name, unless the file exists.
secret() {
  local name=$1
  shift
  if [ -e "$path/$name" ]; then
    keep "$name"
    return
  fi
  # What an interrupted run left there, or a link that someone put there, is removed and not written through.
  rm -f "$path/$name.new"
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

# The folder is closed, so what is checked here can no longer be replaced by someone else.
for name in "${names[@]}"; do
  if [ -L "$path/$name" ] || [ -e "$path/$name" ]; then
    is_plain_file "$name" || {
      echo "$name is not a plain file of yours: refusing to touch it." >&2
      exit 1
    }
  fi
done

if [ -e "$path/owner_database_url" ]; then
  owner_database_url=$(cat "$path/owner_database_url")
  case $owner_database_url in
    postgres://postgres[:@]* | postgresql://postgres[:@]*)
      echo 'owner_database_url still names the superuser. This installation predates the owner role: remove its volumes and its secret files, then install again.' >&2
      exit 1
      ;;
  esac
fi

# The database container creates the owner with owner_password, and the migrations sign in with owner_database_url. A
# new password beside an old address would only be noticed later, when the database is created again.
owner_password=$(random_hex 24)
if [ -e "$path/owner_database_url" ]; then
  owner_password=$(password_of_url "$path/owner_database_url")
  if [ -z "$owner_password" ]; then
    echo 'owner_database_url holds no password. Bring it back from your copy of the secrets folder.' >&2
    exit 1
  fi
  if [ -e "$path/owner_password" ] && [ "$(cat "$path/owner_password")" != "$owner_password" ]; then
    echo 'owner_password and owner_database_url hold different passwords. If the migrations of this installation work, the one in owner_database_url is right: remove owner_password and run this script again. Otherwise, bring both files back from your copy of the secrets folder.' >&2
    exit 1
  fi
fi

# The key that encrypts sensitive fields.
secret secret_key random_key

# The token asked for once, when the first company is created.
secret setup_token random_hex 24

# The PostgreSQL superuser, which makes the backups and restores them.
secret postgres_password random_hex 24

# The role that owns the database. The database container creates it, and the migrations connect as it.
secret owner_password printf '%s\n' "$owner_password"
secret owner_database_url database_url reimbear_owner "$(cat "$path/owner_password")"

# The roles the application works with, each with its own password. The migrations create them.
secret database_url database_url reimbear_app "$(random_hex 24)"
secret auth_database_url database_url reimbear_auth "$(random_hex 24)"
secret jobs_database_url database_url reimbear_jobs "$(random_hex 24)"

# The keys that receipts are read with and distances measured with come from Anthropic and Geoapify, so there is nothing
# to create.
if [ -e "$path/reading_api_key" ]; then keep reading_api_key; fi
if [ -e "$path/maps_api_key" ]; then keep maps_api_key; fi

# The mail server cannot be made up: this file is edited by hand, so its owner may write to it.
email_is_set_up=true
if [ ! -e "$path/smtp_url" ]; then email_is_set_up=false; fi
secret smtp_url echo 'smtp://localhost:25'
if [ "$email_is_set_up" = false ]; then
  chmod 644 "$path/smtp_url"
  echo
  echo "Email is not set up yet: write the address of your mail server in $folder/smtp_url,"
  echo 'for example smtps://reimbear:your-mail-password@smtp.example.com:465'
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
