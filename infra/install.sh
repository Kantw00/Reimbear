#!/bin/sh
# shellcheck shell=bash
#
# Installs Reimbear on this machine: checks the machine, asks for the address, the sender of the emails and the mail
# server, writes the settings and the secrets, and starts everything. docs/self-hosting.md describes the same steps by
# hand.
#
# Usage: infra/install.sh [options], from any folder. See --help.
#
# The script can be run again at any time. It never changes a secret that exists, asks before it changes a setting that
# a person wrote, and leaves an installation that works alone. When a step fails, the next run goes on from there.
#
# The password of the mail server is never given to another command as an argument or in the environment: it goes from
# the terminal to the secret file through the shell itself.
#
# Needs: Bash 3.2 or later, Docker with Compose, Git, and the usual shell tools.

# The first line names the shell that every system has: with "env bash" there, a machine without Bash would only say
# that a file is missing. Another shell hands over to Bash here, before it reaches what it cannot read.
if [ -z "${BASH_VERSION:-}" ]; then
  if command -v bash >/dev/null 2>&1; then exec bash "$0" "$@"; fi
  echo 'This script needs Bash, which is not on this machine: install it, then run this again.' >&2
  exit 1
fi
# Bash that is started as "sh" refuses some of what is below.
set +o posix

# A trace would show the password. A variable that the caller exported, or an "allexport" that it left on, would give
# the password to every command.
set +x +a
unset password reply smtp_url smtp_url_in_place given_smtp_url hex byte rest user
# With it, "cd" can lead to another folder, and prints where it went.
unset CDPATH
set -euo pipefail

usage() {
  cat <<'TEXT'
Usage: infra/install.sh [options]

Installs Reimbear on this machine. Without options, it asks for what it needs.

  --address <name>        the address of Reimbear, for example expenses.example.com, or localhost for a trial
  --mail-from <address>   the sender of the emails, for example reimbear@example.com
  --smtp-url-file <file>  a file that holds the address of the mail server on one line, for example
                          smtps://reimbear:your-mail-password@smtp.example.com:465
                          Create it so that only you can read it, and delete it after the installation
  --yes                   start without asking for a yes. Without --smtp-url-file, email is set up later
  --help                  show this text

A script that has no terminal gives --address, --mail-from and --yes.
TEXT
}

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
caller_folder=$PWD
again=$(printf '%q' "$0")

# Where the guide is, from the folder where the person stands: the short path when it is below that folder.
guide=$root/docs/self-hosting.md
here=$(pwd -P)
case $guide in
  "$here"/*) guide=${guide#"$here"/} ;;
esac

# What the script is doing, for the message that says where it stopped.
doing='checking this machine'
changed=false
explained=false
# The state of the terminal to bring back, while a password is being typed.
terminal=''

bold=''
plain=''
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != dumb ]; then
  bold=$'\033[1m'
  plain=$'\033[0m'
fi

title() { printf '\n%s%s%s\n' "$bold" "$1" "$plain"; }

die() {
  explained=true
  printf '%s\n' "$1" >&2
  exit "${2:-1}"
}

die_with_usage() {
  explained=true
  {
    printf '%s\n\n' "$1"
    usage
  } >&2
  exit 2
}

what_next() {
  if [ "$changed" = true ]; then
    echo "What is done is kept. Run $again again to go on from there."
  else
    echo 'Nothing was changed.'
  fi
}

finish() {
  local status=$?
  if [ -n "$terminal" ]; then stty "$terminal" 2>/dev/null || true; fi
  if [ "$status" -ne 0 ] && [ "$explained" = false ]; then
    printf '\nThe installation stopped while %s. The lines above say why.\n%s\n' "$doing" "$(what_next)" >&2
  fi
}
trap finish EXIT

stop() {
  explained=true
  printf '\n\nStopped while %s. %s\n' "$doing" "$(what_next)" >&2
  exit "$1"
}
trap 'stop 130' INT
trap 'stop 143' TERM

# --- What an answer must look like ---------------------------------------------------------------------------------

# Each function prints one sentence when the answer is wrong, and nothing when it is right.

# In a locale other than C, a range such as a-z can hold other letters.
is_host_name() {
  local LC_ALL=C part='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  [[ $1 =~ ^$part(\.$part)*$ ]] && [ "${#1}" -le 253 ]
}

is_ip_address() { [[ $1 =~ ^[0-9]+(\.[0-9]+){3}$ ]]; }

address_problem() {
  local LC_ALL=C
  case $1 in
    '') echo 'Reimbear needs an address, for example expenses.example.com.' ;;
    localhost) ;;
    *://*) echo 'Write the name alone, without https:// in front, for example expenses.example.com.' ;;
    */*) echo 'Write the name alone, without anything after it, for example expenses.example.com.' ;;
    *:*) echo 'Write the name alone, without a port, for example expenses.example.com.' ;;
    *[A-Z]*) echo 'Write the name in small letters, for example expenses.example.com.' ;;
    *)
      if is_ip_address "$1"; then
        echo 'An IP address cannot get a certificate: give a name, for example expenses.example.com.'
      elif ! is_host_name "$1" || [[ $1 != *.* ]]; then
        echo 'This is not a full name, such as expenses.example.com.'
      fi
      ;;
  esac
}

sender_problem() {
  local LC_ALL=C domain=${1##*@}
  if ! [[ $1 =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || is_ip_address "$domain" ||
    ! is_host_name "$(tr '[:upper:]' '[:lower:]' <<<"$domain")" || [[ $domain != *.* && $domain != localhost ]]; then
    echo 'This is not an email address, such as reimbear@example.com.'
  fi
}

mail_host_problem() {
  local LC_ALL=C
  case $1 in
    '') ;;
    smtp.example.com) echo 'This is only the example: give the name of your own mail server, or press Enter.' ;;
    localhost | 127.*) echo 'In a container, this name is the container itself: give the name of the mail server.' ;;
    *) is_host_name "$1" || echo 'Write the name of the server alone, in small letters, for example smtp.example.com.' ;;
  esac
}

port_problem() {
  if ! [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] || [ "$1" -gt 65535 ]; then
    echo 'A port is a number from 1 to 65535. Most mail servers use 465 or 587.'
  fi
}

mail_user_problem() {
  case $1 in
    *[[:cntrl:]]*) echo 'The user holds a character that cannot be seen. Type it again.' ;;
  esac
}

# infra/hardening.sh cannot look for a password under 8 characters: it would find it everywhere by chance.
password_problem() {
  case $1 in
    *[[:cntrl:]]*) echo 'It holds a character that cannot be seen. Type it again.' ;;
    ????????*) ;;
    *) echo 'It must have at least 8 characters. Type it again, or change it at your mail provider.' ;;
  esac
}

# What the application accepts as the address of the mail server. The sentence never repeats the address, which holds
# the password.
smtp_url_problem() {
  local LC_ALL=C
  local part='([^]/@:?#%[:space:][:cntrl:]]|%[0-9A-Fa-f][0-9A-Fa-f])*'
  local host='([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])'
  if ! [[ $1 =~ ^smtps?://($part(:$part)?@)?$host(:[0-9]{1,5})?/?(\?ignoreTLS=true)?$ ]]; then
    echo 'must hold one line such as smtps://reimbear:your-mail-password@smtp.example.com:465, with the special characters of the password in their percent form'
  elif [[ $1 =~ ^smtp://[^@]*:[^@]+@.*ignoreTLS ]]; then
    echo 'would send the password without encryption: leave out ?ignoreTLS=true'
  elif [[ ${1##*@} =~ :([0-9]+)/?(\?.*)?$ ]] && [ -n "$(port_problem "${BASH_REMATCH[1]}")" ]; then
    echo 'holds a port that is not a number from 1 to 65535'
  fi
}

# --- Options -------------------------------------------------------------------------------------------------------

given_address=''
given_sender=''
given_smtp_url=''
yes=false

# Warns when the group or the other users may read a file that holds the password. What is not a plain file, such as a
# pipe, has nothing to close.
warn_if_open() {
  local mode
  [ -f "$1" ] || return 0
  # shellcheck disable=SC2012 # Only the mode is read, never the name.
  mode=$(ls -ldL "$1" | cut -c5-10)
  case $mode in
    r????? | ???r??)
      {
        echo "Warning: other users of this machine may be able to read $1, which can hold a password."
        echo "  Close it with \"chmod 600 $(printf '%q' "$1")\", and delete it after the installation."
      } >&2
      ;;
  esac
}

read_smtp_url_file() {
  local file=$1 problem
  case $file in
    /*) ;;
    *) file=$caller_folder/$file ;;
  esac
  # What was given is not repeated: someone may have written the address itself there, or the password.
  if [ ! -r "$file" ] || [ -d "$file" ]; then
    die 'The file of --smtp-url-file cannot be read. Give the name of a file that holds the address, never the address itself.' 2
  fi
  given_smtp_url=$(cat "$file")
  problem=$(smtp_url_problem "$given_smtp_url")
  [ -z "$problem" ] || die "The file $file $problem." 2
  warn_if_open "$file"
}

# Refuses an argument that is no option. Only what looks like the name of an option is repeated: the rest can hold a
# password.
die_of_unknown() {
  local LC_ALL=C
  if [[ ${1%%=*} =~ ^--[a-z-]+$ ]]; then die_with_usage "There is no option ${1%%=*}."; fi
  die_with_usage 'One of the arguments is not an option.'
}

while [ $# -gt 0 ]; do
  case $1 in
    --address=* | --mail-from=* | --smtp-url-file=*) set -- "${1%%=*}" "${1#*=}" "${@:2}" ;;
    --yes=* | --help=*) die_with_usage "The option ${1%%=*} takes no value." ;;
    --address | --mail-from | --smtp-url-file)
      [ $# -ge 2 ] || die_with_usage "The option $1 needs a value."
      case $1 in
        --address)
          given_address=$2
          problem=$(address_problem "$2")
          ;;
        --mail-from)
          given_sender=$2
          problem=$(sender_problem "$2")
          ;;
        --smtp-url-file)
          read_smtp_url_file "$2"
          problem=''
          ;;
      esac
      [ -z "$problem" ] || die "$1: $problem" 2
      shift 2
      ;;
    --yes)
      yes=true
      shift
      ;;
    --help)
      usage
      exit 0
      ;;
    *) die_of_unknown "$1" ;;
  esac
done

cd "$root"

# --- The settings and secrets that are there -----------------------------------------------------------------------

env_file=${COMPOSE_ENV_FILES:-.env}
case $env_file in
  *,*) die 'COMPOSE_ENV_FILES names several files: name the one that holds the settings of Reimbear.' ;;
esac

# Prints a setting as a file has it, and nothing when the file or the setting is missing.
setting_in() {
  if [ -f "$1" ]; then sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d "\"'"; fi
}

# Prints a setting of .env that is no longer the one of the example: a person or an earlier run wrote it.
changed_setting() {
  local value
  value=$(setting_in "$env_file" "$1")
  if [ "$value" != "$(setting_in .env.example "$1")" ]; then printf '%s\n' "$value"; fi
}

project=${COMPOSE_PROJECT_NAME:-$(setting_in "$env_file" COMPOSE_PROJECT_NAME)}
project=${project:-reimbear}

secrets_folder() {
  local folder=${SECRETS_DIR:-$(setting_in "$env_file" SECRETS_DIR)}
  folder=${folder:-./secrets}
  case $folder in
    /*) printf '%s\n' "$folder" ;;
    *) printf '%s\n' "$root/${folder#./}" ;;
  esac
}
secrets=$(secrets_folder)

# What infra/init-secrets.sh writes when there is no mail server yet.
no_mail_server=smtp://localhost:25
smtp_url_in_place=''
if [ -f "$secrets/smtp_url" ]; then
  smtp_url_in_place=$(cat "$secrets/smtp_url")
  if [ "$smtp_url_in_place" = "$no_mail_server" ]; then smtp_url_in_place=''; fi
fi

old_address=$(setting_in "$env_file" SITE_ADDRESS)
old_https_port=$(setting_in "$env_file" HTTPS_PORT)
old_public_url=$(setting_in "$env_file" PUBLIC_URL)

# The ports can be given in the environment, for a trial. They are then written to .env with the rest.
http_port=${HTTP_PORT:-$(setting_in "$env_file" HTTP_PORT)}
http_port=${http_port:-80}
https_port=${HTTPS_PORT:-${old_https_port:-443}}

url_of() {
  if [ "${2##*:}" = 443 ]; then printf 'https://%s\n' "$1"; else printf 'https://%s:%s\n' "$1" "${2##*:}"; fi
}

# --- Checks, before anything is changed ----------------------------------------------------------------------------

check_docker() {
  local problem version
  command -v docker >/dev/null ||
    die 'Docker is not installed: install it as https://docs.docker.com/engine/install says, then run this again.'
  if ! version=$(docker version --format '{{.Server.Version}}' 2>/dev/null) || [ -z "$version" ]; then
    problem=$(docker version --format '{{.Server.Version}}' 2>&1 || true)
    case $problem in
      *'permission denied'*)
        die "Your user may not use Docker: run \"sudo usermod -aG docker $(id -un)\", sign out and in again, then run this again."
        ;;
      *) die "Docker is not running: start it, for example with \"sudo systemctl start docker\", then run this again." ;;
    esac
  fi
  # An older one cannot make the network of the database, which is closed to the server itself.
  if [[ $version =~ ^([0-9]+)\. ]] && [ "${BASH_REMATCH[1]}" -lt 28 ]; then
    die "Docker $version is too old: install version 28.0 or later, as https://docs.docker.com/engine/install says."
  fi
  docker compose version >/dev/null 2>&1 ||
    die 'The Compose plugin of Docker is missing: install it as https://docs.docker.com/compose/install says.'
  # Compose builds the images with it.
  docker buildx version >/dev/null 2>&1 ||
    die 'The Buildx plugin of Docker is missing: install it as https://docs.docker.com/engine/install says.'
}

# The containers read files of this folder. On a Mac or on Windows, Docker runs in a virtual machine that sees only the
# folders that are shared with it, and some Linux packages keep it out of others. The engine is asked for a container of an
# image that does not exist: it looks at the file first, and makes nothing in any case.
check_folder_is_seen() {
  local answer
  answer=$(docker create --pull never --mount "type=bind,source=$root/compose.yaml,target=/compose.yaml,readonly" \
    reimbear/no-such-image 2>&1 || true)
  case $answer in
    *'bind source path does not exist'* | *'ounts denied'*)
      die "Docker cannot see the folder $root: share it with Docker, or put it into a folder that is shared, then run this again. See $guide#on-your-own-computer."
      ;;
  esac
}

# The containers of this project, one on each line: service, state, status and folder of the installation.
containers=''
find_containers() {
  containers=$(docker ps --all --filter "label=com.docker.compose.project=$project" --format \
    '{{.Label "com.docker.compose.service"}}|{{.State}}|{{.Status}}|{{.Label "com.docker.compose.project.working_dir"}}')
}

has_container() { grep -q "^$1" <<<"$containers"; }

check_other_installation() {
  local folder
  while IFS='|' read -r _ _ _ folder; do
    # A folder that is gone was moved or removed: this one may take its place.
    if [ -n "$folder" ] && [ -d "$folder" ] && [ "$(cd "$folder" && pwd -P)" != "$root" ]; then
      die "Reimbear is already installed on this machine from another folder: go on in $folder."
    fi
  done <<<"$containers"
}

works() {
  has_container 'app|running|.*(healthy)' &&
    { has_container 'proxy|running|' || { ! has_container 'proxy|' && [ -e compose.override.yaml ]; }; }
}

database_volume() {
  docker volume ls --quiet --filter "label=com.docker.compose.project=$project" \
    --filter 'label=com.docker.compose.volume=db_data'
}

# New secrets would not open an existing database, nor read what is encrypted in it.
check_secrets_of_database() {
  local name
  [ -n "$(database_volume)" ] || return 0
  for name in secret_key postgres_password owner_database_url; do
    [ -e "$secrets/$name" ] ||
      die "This machine still has the database of an earlier Reimbear, but not its secret file $name: bring your copy of the secrets back first, as $guide#copy-the-secrets-folder says."
  done
}

check_room() {
  local info memory folder free
  info=$(docker info --format '{{.MemTotal}} {{.DockerRootDir}}')
  memory=${info%% *}
  # A machine sold with 2 GB reports a little less.
  if [[ $memory =~ ^[0-9]+$ ]] && [ "$memory" -lt 1800000000 ]; then
    echo 'Warning: Docker has less than 2 GB of memory here. The installation may fail, or Reimbear may be slow.'
  fi
  # With Docker Desktop or Colima, the folder of Docker is in a virtual machine.
  folder=${info#* }
  [ -d "$folder" ] || folder=$root
  free=$(df -Pk "$folder" 2>/dev/null | awk 'NR == 2 { print $4 }') || free=''
  if [[ $free =~ ^[0-9]+$ ]] && [ "$free" -lt 5000000 ]; then
    echo 'Warning: there is less than 5 GB of free disk space. The installation may fail: make some room first.'
  fi
}

# Something answers on the port of this machine.
is_taken() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}

check_ports() {
  local port
  # Only the ones that are given now: .env can also say on which address to listen.
  for port in HTTP_PORT HTTPS_PORT; do
    [ -z "${!port:-}" ] || [ -z "$(port_problem "${!port}")" ] || die "$port must be a number from 1 to 65535."
  done
  for port in "$http_port" "$https_port"; do
    if [[ ${port##*:} =~ ^[0-9]+$ ]] && [ -n "$(port_problem "${port##*:}")" ]; then
      die "$env_file gives the port $port, and a port is a number from 1 to 65535: change it there."
    fi
  done
  # The proxy of this installation holds them.
  if has_container 'proxy|running|'; then return 0; fi
  for port in "$http_port" "$https_port"; do
    if [[ $port =~ ^[0-9]+$ ]] && is_taken "$port"; then
      die "Port $port is already used on this machine: stop the program that uses it, or read $guide#with-your-own-proxy to keep it, or $guide#on-your-own-computer for a trial."
    fi
  done
}

echo 'Checking this machine'
check_docker
check_folder_is_seen
find_containers
check_other_installation
if works; then
  echo "Reimbear already works here${old_public_url:+, at $old_public_url}. Nothing was changed."
  echo "To change a setting or to update, see $guide."
  exit 0
fi
check_secrets_of_database
check_room
check_ports

# --- Questions -----------------------------------------------------------------------------------------------------

doing='asking for the settings'

# Asks until the answer is right: the variable to set, the question, the check, and what Enter stands for.
ask() {
  local reply sentence
  while true; do
    printf '  %s%s: ' "$2" "${4:+ [$4]}"
    read -r reply || stop 1
    reply=${reply:-${4:-}}
    sentence=$("$3" "$reply")
    [ -n "$sentence" ] || break
    printf '  %s\n' "$sentence"
  done
  printf -v "$1" '%s' "$reply"
}

# The terminal hides what is typed from before the question to after the last answer. "read -s" alone hides it only
# while it reads, so the first letters of someone who types fast would be shown.
ask_password() {
  local sentence
  terminal=$(stty -g)
  stty -echo
  while true; do
    printf '  Password (it stays hidden): '
    IFS= read -r password || stop 1
    echo
    sentence=$(password_problem "$password")
    [ -n "$sentence" ] || break
    printf '  %s\n' "$sentence"
  done
  stty "$terminal"
  terminal=''
}

# Writes a text in its percent form, for a URL. The text goes through a pipe, never through an argument.
percent_encoded() {
  local hex byte
  hex=$(printf '%s' "$1" | od -A n -v -t x1 | tr -d ' \n' | tr 'a-f' 'A-F')
  while [ -n "$hex" ]; do
    byte=${hex:0:2}
    hex=${hex:2}
    case $byte in
      # The letters, the digits and - . _ ~
      3[0-9] | 4[1-9A-F] | 5[0-9A] | 6[1-9A-F] | 7[0-9A] | 2D | 2E | 5F | 7E) printf '%b' "\\x$byte" ;;
      *) printf '%%%s' "$byte" ;;
    esac
  done
}

address=''
sender=''
smtp_url=''

ask_address() {
  title 'Address'
  echo '  What people type to open Reimbear, for example expenses.example.com.'
  echo '  For a trial on this machine, write localhost.'
  ask address 'Address' address_problem "$1"
}

ask_sender() {
  title 'Sender of the emails'
  echo '  An address that your mail server accepts as sender, for example reimbear@example.com.'
  ask sender 'Sender' sender_problem "$1"
}

ask_mail_server() {
  local mail_host mail_port mail_user scheme=smtp
  local password=''
  title 'Mail server'
  echo '  Reimbear sends its emails through your mail server, for example smtp.example.com.'
  if [ -n "$smtp_url" ]; then
    echo "  Press Enter to keep $(server_of "$smtp_url")."
  elif [ -n "$smtp_url_in_place" ]; then
    echo '  Press Enter to keep the one that is set up.'
  else
    echo '  Press Enter to set it up later.'
  fi
  ask mail_host 'Host' mail_host_problem ''
  [ -n "$mail_host" ] || return 0
  echo '  Port 465 is encrypted from the start. The others, such as 587, use STARTTLS.'
  ask mail_port 'Port' port_problem 465
  echo '  The name you sign in to the mail server with. Press Enter if it asks for none.'
  ask mail_user 'User' mail_user_problem ''
  case $mail_port in
    465 | 2465) scheme=smtps ;;
  esac
  if [ -n "$mail_user" ]; then
    ask_password
    smtp_url="$scheme://$(percent_encoded "$mail_user"):$(percent_encoded "$password")@$mail_host:$mail_port"
  else
    smtp_url="$scheme://$mail_host:$mail_port"
  fi
}

# Prints the host and the port of the address of a mail server, and never its user or password.
server_of() {
  local rest
  if [ -n "$(smtp_url_problem "$1")" ]; then
    echo 'the one in secrets/smtp_url'
    return
  fi
  rest=${1#*://}
  rest=${rest##*@}
  printf '%s\n' "${rest%%[/?]*}"
}

# Prints the server as server_of does, and its user, but never the password.
server_and_user_of() {
  local rest user=''
  printf '%s' "$(server_of "$1")"
  if [ -z "$(smtp_url_problem "$1")" ]; then
    rest=${1#*://}
    if [[ $rest == *@* ]]; then user=${rest%%[:@]*}; fi
  fi
  if [ -n "$user" ]; then
    rest=${user//\\/\\\\}
    rest=$(printf '%b' "${rest//%/\\x}")
    # As it is in the file, when a character of it cannot be seen.
    if [ -z "$(mail_user_problem "$rest")" ]; then user=$rest; fi
    printf ', user %s' "$user"
  fi
}

# The full address follows the name, unless a person wrote one that does not come from it.
public_url_for() {
  if [ -z "$old_public_url" ] || [ "$old_public_url" = "$(setting_in .env.example PUBLIC_URL)" ] ||
    [ "$old_public_url" = "$(url_of "$old_address" "${old_https_port:-443}")" ]; then
    url_of "$1" "$https_port"
  else
    printf '%s\n' "$old_public_url"
  fi
}

# What an answer replaces, if anything.
instead_of() { if [ -n "$1" ] && [ "$1" != "$2" ]; then printf ', instead of %s' "$1"; fi; }

# Shows the ports that are not the usual ones, or that replace others. No question is about them, so a person who does
# not want those of the environment is told how to keep the others.
show_ports() {
  local http https
  http=$(instead_of "$written_http_port" "$http_port")
  https=$(instead_of "$written_https_port" "$https_port")
  if [ "$http_port" != 80 ] || [ -n "$http" ]; then printf '  HTTP port    %s%s\n' "$http_port" "$http"; fi
  if [ "$https_port" != 443 ] || [ -n "$https" ]; then printf '  HTTPS port   %s%s\n' "$https_port" "$https"; fi
  if [ -n "$http$https" ]; then
    echo '  The new ports come from HTTP_PORT and HTTPS_PORT in your environment. To keep the ones that are there,'
    echo '  press Ctrl-C, unset these variables and run this again.'
  fi
}

show_settings() {
  title 'Reimbear will be installed with'
  printf '  Address      %s%s\n' "$(public_url_for "$address")" "$(instead_of "$written_address" "$address")"
  show_ports
  printf '  Sender       %s%s\n' "$sender" "$(instead_of "$written_sender" "$sender")"
  if [ -n "$smtp_url" ]; then
    printf '  Mail server  %s' "$(server_and_user_of "$smtp_url")"
    if [ -n "$smtp_url_in_place" ] && [ "$smtp_url" != "$smtp_url_in_place" ]; then
      printf ', instead of %s' "$(server_and_user_of "$smtp_url_in_place")"
    fi
    echo
  elif [ -n "$smtp_url_in_place" ]; then
    printf '  Mail server  %s, as it is set up\n' "$(server_and_user_of "$smtp_url_in_place")"
  else
    printf '  Mail server  later\n'
  fi
}

confirm() {
  local reply
  while true; do
    printf '%s (yes or no): ' "$1"
    read -r reply || stop 1
    case $reply in
      y | Y | yes | Yes | YES) return 0 ;;
      n | N | no | No | NO) return 1 ;;
    esac
  done
}

written_address=$(changed_setting SITE_ADDRESS)
written_sender=$(changed_setting MAIL_FROM)
written_http_port=$(changed_setting HTTP_PORT)
written_https_port=$(changed_setting HTTPS_PORT)

refuse_other_port() {
  if [ -n "$2" ] && [ -n "$3" ] && [ "$2" != "$3" ]; then
    die "$env_file already says $1=$3, and your environment says $1=$2: change it in $env_file, or unset $1."
  fi
}

# With --yes nobody is asked, so nothing that is there is replaced.
if [ "$yes" = true ]; then
  if [ -n "$given_address" ] && [ -n "$written_address" ] && [ "$given_address" != "$written_address" ]; then
    die "$env_file already says SITE_ADDRESS=$written_address: change it there, or leave out --address."
  fi
  if [ -n "$given_sender" ] && [ -n "$written_sender" ] && [ "$given_sender" != "$written_sender" ]; then
    die "$env_file already says MAIL_FROM=$written_sender: change it there, or leave out --mail-from."
  fi
  if [ -n "$given_smtp_url" ] && [ -n "$smtp_url_in_place" ] && [ "$given_smtp_url" != "$smtp_url_in_place" ]; then
    die 'There is already a mail server in secrets/smtp_url: change it there, or leave out --smtp-url-file.'
  fi
  refuse_other_port HTTP_PORT "${HTTP_PORT:-}" "$written_http_port"
  refuse_other_port HTTPS_PORT "${HTTPS_PORT:-}" "$written_https_port"
fi

address=${given_address:-$written_address}
sender=${given_sender:-$written_sender}
smtp_url=$given_smtp_url

if [ -n "$address" ]; then
  problem=$(address_problem "$address")
  [ -z "$problem" ] || die "SITE_ADDRESS in $env_file is wrong. $problem"
fi
if [ ! -t 0 ]; then
  [ -n "$address" ] || die_with_usage 'The address of Reimbear is missing: give --address.'
  [ -n "$sender" ] || die_with_usage 'The sender of the emails is missing: give --mail-from.'
  [ "$yes" = true ] || die_with_usage 'Nobody can say yes without a terminal: give --yes.'
fi

# What Enter stands for in the question about the sender: only a trial has an answer that is always right.
usual_sender() { if [ "$address" = localhost ]; then echo reimbear@localhost; fi; }

if [ -z "$address" ]; then ask_address "$old_address"; fi
if [ -z "$sender" ]; then ask_sender "$(usual_sender)"; fi
if [ -z "$smtp_url$smtp_url_in_place" ] && [ "$yes" = false ]; then ask_mail_server; fi
show_settings
if [ "$yes" = false ]; then
  echo
  until confirm 'Is this right?'; do
    ask_address "$address"
    ask_sender "$sender"
    ask_mail_server
    show_settings
    echo
  done
fi

# --- The code, the settings and the secrets ------------------------------------------------------------------------

title 'Preparing the files'
changed=true

# The containers read the code as users of their own. With a private umask, Git makes files that only their owner can
# read. Only what they need is opened: a person may keep private files in these folders.
doing='making the code readable for the containers'

# The file that a container mounts. The folders it is in can stay closed.
chmod go+r infra/db-init/10-owner.sh

# Prints the files and folders that the image is built from, as Git knows them, each followed by a null character. Git
# would refuse a folder that belongs to someone else, for example under sudo.
code_of_image() {
  git -c safe.directory="$root" ls-tree -r -t -z --name-only HEAD \
    apps packages package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json LICENSE 2>/dev/null || true
}

open_code_of_image() {
  local one
  local code=()
  while IFS= read -r -d '' one; do
    # A link could lead out of the code. A file that a person removed is not there to open.
    if [ -e "$one" ] && [ ! -L "$one" ]; then code+=("$one"); fi
  done < <(code_of_image)
  if [ "${#code[@]}" -gt 0 ]; then
    chmod go+rX "${code[@]}"
  else
    echo 'Warning: Git does not know this folder, so the permissions of the code stay as they are.'
    echo "  If Reimbear does not start, get the code with \"git clone\", as $guide#install says."
  fi
}
open_code_of_image

doing="writing the settings to $env_file"

# Gives the settings, as NAME=value, their value in .env. The file is replaced in one move, so that an interruption
# leaves the old one or the new one. It is left alone when it already says all of it.
write_settings() {
  local source=$env_file new=$env_file.new
  [ -e "$env_file" ] || source=.env.example
  # What an interrupted run left there, or a link that someone put there, is removed and not written through.
  rm -f "$new"
  # The copy gives the new file the permissions of the old one.
  cp -p "$source" "$new"
  awk -v settings="$*" '
    BEGIN {
      count = split(settings, list, " ")
      for (i = 1; i <= count; i++) { name = list[i]; sub(/=.*/, "", name); names[i] = name; line[name] = list[i] }
    }
    { name = $0; sub(/=.*/, "", name); if (name in line) { $0 = line[name]; found[name] = 1 }; print }
    END { for (i = 1; i <= count; i++) if (!(names[i] in found)) print line[names[i]] }
  ' "$source" >"$new"
  mv "$new" "$env_file"
}

# Docker cannot make a network with IPv6 where the kernel has it turned off. Only Docker can tell: with Docker Desktop or
# Colima, it has a kernel of its own. Another error is left for the start, which shows it.
docker_lacks_ipv6() {
  local name=$project-check said lacks=1
  # An interrupted run may have left it.
  docker network rm "$name" >/dev/null 2>&1 || true
  if ! said=$(docker network create --ipv6 "$name" 2>&1); then
    case $said in
      *IPv6* | *ipv6* | *ip6tables*) lacks=0 ;;
    esac
  fi
  docker network rm "$name" >/dev/null 2>&1 || true
  return "$lacks"
}

wanted=()
want() {
  if [ "$(setting_in "$env_file" "$1")" != "$2" ]; then wanted+=("$1=$2"); fi
}
want SITE_ADDRESS "$address"
want PUBLIC_URL "$(public_url_for "$address")"
want MAIL_FROM "$sender"
if [ -n "${HTTP_PORT:-}" ]; then want HTTP_PORT "$HTTP_PORT"; fi
if [ -n "${HTTPS_PORT:-}" ]; then want HTTPS_PORT "$HTTPS_PORT"; fi
if [ "$(setting_in "$env_file" EDGE_IPV6)" != false ] && docker_lacks_ipv6; then
  want EDGE_IPV6 false
  echo "Docker cannot use IPv6 on this machine: Reimbear is set up without IPv6. See $guide#ipv6"
fi
if [ "${#wanted[@]}" -gt 0 ] || [ ! -e "$env_file" ]; then write_settings ${wanted[@]+"${wanted[@]}"}; fi
echo "The settings are in $env_file"

# From here on Compose reads them from the file, and not from what the caller may have in the environment.
unset SITE_ADDRESS PUBLIC_URL MAIL_FROM HTTP_PORT HTTPS_PORT EDGE_IPV6

doing='creating the secrets'
if ! said=$(infra/init-secrets.sh); then
  printf '%s\n' "$said"
  exit 1
fi
secrets=$(secrets_folder)

# The folder is closed, which protects the file. The containers must be able to read it.
write_smtp_url() {
  rm -f "$secrets/smtp_url.new"
  (umask 077 && printf '%s\n' "$smtp_url" >"$secrets/smtp_url.new")
  chmod 644 "$secrets/smtp_url.new"
  mv "$secrets/smtp_url.new" "$secrets/smtp_url"
}
if [ -n "$smtp_url" ] && [ "$smtp_url" != "$smtp_url_in_place" ]; then write_smtp_url; fi
echo "The secrets are in $secrets, which only you can open"

# --- The name ------------------------------------------------------------------------------------------------------

# Prints the IP addresses that a name leads to, seen from this machine. macOS has no getent.
addresses_of() {
  { getent ahosts "$1" || getent hosts "$1" || dscacheutil -q host -a name "$1"; } 2>/dev/null |
    awk '/^ip(v6)?_address:/ { print $2 } /^[0-9a-f:.]+[ \t]/ { print $1 }' | sort -u || true
}

# Prints the IP addresses that this machine has on the internet. It knows none when it is behind a router.
own_public_addresses() {
  { ip addr || ifconfig; } 2>/dev/null |
    awk '{ for (i = 1; i < NF; i++) if ($i ~ /^inet6?$/) { a = $(i + 1); sub(/^addr:/, "", a); sub(/[\/%].*/, "", a); print a } }' |
    grep -vE '^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.|^::1?$|^f[cde]' |
    sort -u || true
}

on_one_line() { tr '\n' ' ' <<<"$1" | sed 's/ *$//'; }

# Says what to change when the name does not lead here, and nothing when it does.
check_name() {
  local own there elsewhere='' certain=false one family
  there=$(addresses_of "$address")
  own=$(own_public_addresses)
  for one in $there; do
    if grep -qxF -- "$one" <<<"$own"; then continue; fi
    elsewhere="$elsewhere$one "
    # The IPv4 address of this machine says nothing about its IPv6 address, nor the other way round.
    case $one in
      *:*) family=: ;;
      *) family=. ;;
    esac
    if grep -qF "$family" <<<"$own"; then certain=true; fi
  done
  elsewhere=${elsewhere% }

  if [ -z "$there" ]; then
    title "$address does not exist yet"
    echo "  Where you manage the name, add an A record that points to this server${own:+: $(on_one_line "$own")}."
  elif [ -z "$elsewhere" ]; then
    return 0
  elif [[ " $elsewhere" == *' 127.'* || " $elsewhere " == *' ::1 '* ]]; then
    # Many servers give their own name to themselves, in /etc/hosts.
    title "Check where $address leads"
    echo '  This server uses the name for itself, so it cannot tell where the name leads from outside.'
    echo '  Where you manage the name, its A record must point to this server.'
  elif [ "$certain" = true ]; then
    title "$address does not point to this server"
    echo "  It points to $elsewhere, and this server is $(on_one_line "$own")."
    echo '  Change its A and AAAA records where you manage the name.'
  else
    title "Check where $address leads"
    echo "  $address points to $elsewhere. If this is not the public address of this server,"
    echo '  change its A and AAAA records where you manage the name.'
  fi
}

# Nothing depends on the name: the certificate comes by itself later.
if [ "$address" != localhost ]; then
  doing='checking the name'
  name_warning=$(check_name)
  if [ -n "$name_warning" ]; then
    printf '%s\n' "$name_warning"
    echo '  The installation goes on. Reimbear gets its certificate by itself once the name is right.'
  fi
fi

# --- The start -----------------------------------------------------------------------------------------------------

doing='starting Reimbear'
in_root="cd $(printf '%q' "$root")"

# The first start of the database failed, and PostgreSQL does not prepare it a second time. It then has no owner. It is
# removed only when it has no table either, which proves that it never held anything.
database_is_unfinished() {
  has_container 'db|running|' || return 1
  [ "$(docker compose exec --no-TTY db psql --username postgres --dbname reimbear --no-psqlrc --quiet --tuples-only \
    --no-align --command "select (select count(*) from pg_catalog.pg_roles where rolname = 'reimbear_owner') + (select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog', 'information_schema'))" \
    </dev/null 2>/dev/null)" = 0 ]
}

if database_is_unfinished; then
  echo
  echo 'The database did not finish its first start, and holds nothing. It has to be made again.'
  if [ "$yes" = false ] && ! confirm 'Remove the empty database?'; then
    die "Nothing was removed. To do it by hand, see $guide#when-the-first-start-fails."
  fi
  docker compose rm --stop --force db
  docker volume rm "$(database_volume)" >/dev/null
fi

title 'Building and starting Reimbear'
echo '  The first time, this takes several minutes: it downloads what it needs and builds the application.'
echo
# The containers are always made again. They read the secret files only when they start, and Compose would keep those of
# a run that failed although the mail server was changed since.
if ! docker compose up --detach --build --wait --wait-timeout 300 --force-recreate; then
  explained=true
  {
    echo
    echo 'The installation stopped while starting Reimbear.'
    echo '  If the build failed, the lines above say why. If a container did not start, read why with:'
    echo "  $in_root && docker compose logs"
    echo "  See also $guide#when-the-first-start-fails."
    what_next
  } >&2
  exit 1
fi

# --- What comes next -----------------------------------------------------------------------------------------------

title 'Reimbear is installed'
printf '  Open         %s%s%s\n' "$bold" "$(setting_in "$env_file" PUBLIC_URL)" "$plain"
printf '  Setup token  %s\n' "$(cat "$secrets/setup_token")"
echo
echo '  The token is asked for once, when you create the first company.'
if [ "$address" = localhost ]; then
  echo "  Your browser warns about the certificate, as it must for a trial: see $guide#on-your-own-computer."
fi
if [ "$(cat "$secrets/smtp_url")" = "$no_mail_server" ]; then
  echo "  Reimbear cannot send emails yet: see $guide#email."
fi

# The build has scrolled the first warning away. The name can have become right meanwhile, so it is looked up again.
if [ "$address" != localhost ]; then
  name_warning=$(check_name)
  if [ -n "$name_warning" ]; then
    printf '%s\n' "$name_warning"
    echo '  Reimbear gets its certificate by itself once the name is right.'
  fi
fi

title 'Do these two things next'
echo "  1. Set up the backups: $guide#backup-and-restore"
echo "  2. Keep a copy of the secrets outside this server: $guide#copy-the-secrets-folder"
