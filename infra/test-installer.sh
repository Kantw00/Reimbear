#!/usr/bin/env bash
#
# Tests infra/install.sh without building or starting anything: the checks that fail, wrong answers, passwords,
# a second run and interrupted runs. infra/smoke.sh tests a real installation.
#
# Usage: infra/test-installer.sh
#
# Each test installs a small copy of the repository, in a temporary folder whose path holds a space. The installer
# only finds the commands of a folder made here. There, "docker" and the commands that look up names are fakes that
# answer what the test wants. The others are the real ones, behind a wrapper that writes down the arguments and the
# environment of each call: that is how a password that leaks to another process is found. It also refuses the long
# options, such as --quiet, which the commands of a small server do not know: those of BusyBox, for example.
#
# Needs: Bash, Git, the usual shell tools, and Python 3, which plays the person at the terminal.

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/reimbear-installer.XXXXXX")
trap 'rm -rf "$work"' EXIT

bin=$work/bin
state=$work/state
calls=$work/calls
copy="$work/a folder/reimbear"
output=$work/output
status=0
tests=0

# Ports that nothing listens on, so that the tests do not depend on what runs on this machine.
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
answers=(--address expenses.example.com --mail-from reimbear@example.com)

# The folder from which the installer is run.
stand=$work

# --- The commands that the installer finds -------------------------------------------------------------------------

# Every command that infra/install.sh and infra/init-secrets.sh may use. Another one would not be found, and its test
# would fail: the installer promises to need nothing else.
real_commands=(awk base64 cat chmod cp cut df dirname git grep head id ls mkdir mv od rm sed sort stty tail tr uname)

make_commands() {
  local name
  mkdir -p "$bin"
  ln -s "$(command -v bash)" "$bin/bash"
  for name in "${real_commands[@]}"; do
    cat >"$bin/$name" <<SH
#!/bin/sh
for option; do
  case "$name \$option" in
    git*) break ;;
    *' --') break ;;
    *' --'*) echo "$name: unrecognized option: \$option" >&2; exit 2 ;;
  esac
done
{ echo "$name \$*"; /usr/bin/env; } >>'$calls'
if [ -e '$state/watched' ]; then
  while IFS= read -r file; do /bin/ls -ld "\$file"; done <'$state/watched' >>'$state/modes'
fi
if [ -e '$state/stop-at' ]; then
  # One line for each call, added in one write: the commands of a pipe run at the same time.
  echo "$name" >>'$state/count'
  stop_at=\$(/bin/cat '$state/stop-at')
  if [ "\$stop_at" -gt 0 ] && [ "\$(/usr/bin/wc -l <'$state/count')" -ge "\$stop_at" ]; then
    kill -9 "\$(/bin/cat '$state/pid')" "\$PPID" 2>/dev/null
    exit 1
  fi
fi
# The command itself finds the others where they are on this machine.
PATH='$PATH' exec '$(command -v "$name")' "\$@"
SH
  done

  # What each fake answers is in a file of the state folder, which a test writes.
  cat >"$bin/docker" <<SH
#!/bin/sh
state='$state'
{ echo "docker \$*"; /usr/bin/env; PATH='$PATH' ps -A -o args; } >>'$calls'
case "\$*" in
  version*)
    if [ -e "\$state/docker-error" ]; then /bin/cat "\$state/docker-error" >&2; exit 1; fi
    /bin/cat "\$state/docker-version" ;;
  'compose version'*) [ ! -e "\$state/no-compose" ] ;;
  'buildx version'*) [ ! -e "\$state/no-buildx" ] ;;
  'network create --ipv6'*) if [ -e "\$state/network-error" ]; then /bin/cat "\$state/network-error" >&2; exit 1; fi ;;
  'network rm'*) ;;
  info*) /bin/cat "\$state/docker-info" ;;
  ps*) if [ -e "\$state/containers" ]; then /bin/cat "\$state/containers"; fi ;;
  'volume ls'*) if [ -e "\$state/volumes" ]; then /bin/cat "\$state/volumes"; fi ;;
  'volume rm'*) rm "\$state/volumes" ;;
  'compose exec'*psql*) /bin/cat "\$state/database" ;;
  'create --pull never'*)
    if [ -e "\$state/unseen-folder" ]; then
      echo 'Error response from daemon: invalid mount config for type "bind": bind source path does not exist: /somewhere' >&2
    else
      echo 'Error response from daemon: No such image: reimbear/no-such-image:latest' >&2
    fi
    exit 1 ;;
  'compose rm'*) ;;
  'compose up'*)
    if [ -e "\$state/interrupt" ]; then kill -INT "\$PPID"; exit 130; fi
    if [ -e "\$state/up-error" ]; then /bin/cat "\$state/up-error" >&2; exit 1; fi
    if [ -e "\$state/names-later" ]; then mv "\$state/names-later" "\$state/names"; fi
    echo up >>"\$state/started" ;;
  *) echo "The fake docker does not know: \$*" >&2; exit 1 ;;
esac
SH

  cat >"$bin/getent" <<SH
#!/bin/sh
[ -e '$state/names' ] && /bin/cat '$state/names'
SH
  cat >"$bin/ip" <<SH
#!/bin/sh
/bin/cat '$state/own-addresses'
SH
  # Not the link to Bash, whose mode is not ours to change.
  chmod +x "$bin/docker" "$bin/getent" "$bin/ip"
  for name in "${real_commands[@]}"; do chmod +x "$bin/$name"; done
}

# --- Running the installer -----------------------------------------------------------------------------------------

# Copies what the installer needs. This script stays out: it holds the passwords that the tests look for.
copy_repository() {
  local name
  mkdir -p "$copy/apps/api" "$copy/packages/core" "$copy/docs"
  cp "$root/docs/self-hosting.md" "$copy/docs/"
  echo '{}' >"$copy/apps/api/package.json"
  echo '{}' >"$copy/packages/core/package.json"
  for name in infra compose.yaml .env.example package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json LICENSE; do
    cp -R "$root/$name" "$copy/$name"
  done
  rm "$copy/infra/test-installer.sh"
  # The installer opens only the files that Git knows.
  in_git init --quiet
  in_git add --all
  in_git commit --quiet --message 'The code'
}

in_git() {
  git -C "$copy" -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false -c core.hooksPath=/dev/null \
    -c core.excludesFile=/dev/null "$@"
}

# Starts a test: a new copy of the repository, and a machine on which everything is right.
begin() {
  test_name=$1
  tests=$((tests + 1))
  rm -rf "$copy" "$state" "$calls"
  mkdir -p "$state"
  copy_repository
  echo '29.5.2' >"$state/docker-version"
  echo "8000000000 $work" >"$state/docker-info"
  echo '203.0.113.7     STREAM expenses.example.com' >"$state/names"
  echo '    inet 203.0.113.7/24 brd 203.0.113.255 scope global eth0' >"$state/own-addresses"
}

# Runs the installer of the copy from another folder, in an environment that holds only what is given here. A variable
# that the caller exported would be given to every command with the value that the installer puts in it.
in_clean_environment() {
  (cd "$stand" && exec env -i PATH="$bin" HOME="$work" TERM=xterm SHELLOPTS=allexport password=- smtp_url=- hex=- \
    "${ports[@]}" "$@")
}

# Without a terminal, as a script does.
install() {
  status=0
  in_clean_environment "$copy/infra/install.sh" "$@" >"$output" 2>&1 </dev/null || status=$?
}

# With a person at a terminal. The conversation is in the file $work/conversation: on each line, what the installer
# must say, a tab, and what the person then types. ^C and ^D are the keys.
install_at_terminal() {
  status=0
  in_clean_environment "$(command -v python3)" "$work/person.py" "$work/conversation" \
    "$copy/infra/install.sh" "$@" >"$output" 2>&1 || status=$?
}

says() { printf '%s\t%s\n' "$1" "$2" >>"$work/conversation"; }
new_conversation() { : >"$work/conversation"; }

write_person() {
  cat >"$work/person.py" <<'PYTHON'
import os, pty, select, signal, sys, time

turns = [line.rstrip('\n').split('\t') for line in open(sys.argv[1], encoding='utf-8')]
pid, terminal = pty.fork()
if pid == 0:
    os.execv(sys.argv[2], sys.argv[2:])

transcript = b''

def read_more(deadline):
    """Reads what the installer says. Returns False when it has ended."""
    global transcript
    if not select.select([terminal], [], [], max(0, deadline - time.time()))[0]:
        os.kill(pid, signal.SIGKILL)
        sys.stdout.write(transcript.decode())
        sys.exit('The installer says nothing more, and has not ended.')
    try:
        data = os.read(terminal, 4096)
    except OSError:
        return False
    transcript += data
    return bool(data)

position = 0
for expected, answer in turns:
    deadline = time.time() + 30
    while (found := transcript.find(expected.encode(), position)) < 0:
        if not read_more(deadline):
            sys.stdout.write(transcript.decode())
            sys.exit(f'The installer ended before it said: {expected}')
    position = found + len(expected.encode())
    # Typed at once, as someone who types fast does: a hidden question must hide the answer already.
    keys = {'^C': b'\x03', '^D': b'\x04'}
    os.write(terminal, keys.get(answer, answer.encode() + b'\n'))
while read_more(time.time() + 60):
    pass
sys.stdout.write(transcript.decode().replace('\r\n', '\n'))
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
PYTHON
}

# --- What a test expects -------------------------------------------------------------------------------------------

fail() {
  {
    echo "FAIL: $test_name: $1"
    echo '--- What the installer said:'
    cat "$output"
  } >&2
  exit 1
}

passed() { echo "ok    $test_name"; }

expect_status() { [ "$status" -eq "$1" ] || fail "it ended with status $status instead of $1"; }
expect_said() { grep -qF -- "$1" "$output" || fail "it did not say: $1"; }
expect_not_said() { if grep -qF -- "$1" "$output"; then fail "it said: $1"; fi; }
# What it says once Reimbear is installed, which is what the person still sees at the end.
expect_said_at_end() {
  sed -n '/Reimbear is installed/,$p' "$output" | grep -qF -- "$1" || fail "it did not say at the end: $1"
}
expect_setting() {
  [ "$(grep "^$1=" "$copy/.env")" = "$1=$2" ] || fail ".env says $(grep "^$1=" "$copy/.env" || echo nothing) instead of $1=$2"
}
expect_mail_server() {
  [ "$(cat "$copy/secrets/smtp_url")" = "$1" ] || fail "secrets/smtp_url holds $(cat "$copy/secrets/smtp_url") instead of $1"
}
expect_started() { [ -e "$state/started" ] || fail 'it did not start Reimbear'; }
expect_not_started() { [ ! -e "$state/started" ] || fail 'it started Reimbear'; }

# Nothing was written or started.
expect_untouched() {
  expect_not_started
  [ ! -e "$copy/.env" ] || fail 'it wrote .env'
  [ ! -e "$copy/secrets" ] || fail 'it created the secrets folder'
}

# The text is nowhere but in the file it belongs to: not in what was said, nor in the arguments or the environment of
# another process, nor in a file left behind.
expect_nowhere() {
  local text=$1 found
  [ -s "$calls" ] || fail 'no call was written down'
  if grep -qF -- "$text" "$output"; then fail 'a password is in the output'; fi
  if grep -qF -- "$text" "$calls"; then fail 'a password is in the arguments or in the environment of a process'; fi
  found=$(grep -rlF -- "$text" "$copy" || true)
  case $found in
    '' | "$copy/secrets/smtp_url") ;;
    *) fail "a password is in $found" ;;
  esac
}

mode_of() {
  # shellcheck disable=SC2012 # Only the mode is read, never the name.
  ls -ld "$1" | cut -c1-10
}

# Prints every secret with its content, but the address of the mail server.
secrets_of_copy() {
  (cd "$copy/secrets" 2>/dev/null && grep -r '' . | grep -v '^\./smtp_url:' | grep -v '\.new:' | sort) || true
}

make_commands
write_person

# --- Checks before anything is changed -----------------------------------------------------------------------------

begin 'Docker is missing'
mv "$bin/docker" "$work/docker"
install "${answers[@]}" --yes
mv "$work/docker" "$bin/docker"
expect_status 1
expect_said 'Docker is not installed'
expect_untouched
passed

begin 'Docker is not running'
echo 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?' >"$state/docker-error"
install "${answers[@]}" --yes
expect_status 1
expect_said 'Docker is not running'
expect_untouched
passed

begin 'The user may not use Docker'
echo 'permission denied while trying to connect to the Docker daemon socket' >"$state/docker-error"
install "${answers[@]}" --yes
expect_status 1
expect_said 'may not use Docker'
expect_said 'usermod -aG docker'
expect_untouched
passed

for version in 26.1.4 27.5.1; do
  begin "Docker $version is too old"
  echo "$version" >"$state/docker-version"
  install "${answers[@]}" --yes
  expect_status 1
  expect_said "Docker $version is too old"
  expect_said '28.0'
  expect_untouched
  passed
done

for version in 28.0.0 28.0.4 30.1.0-rc.1; do
  begin "Docker $version is recent enough"
  echo "$version" >"$state/docker-version"
  install "${answers[@]}" --yes
  expect_status 0
  expect_started
  passed
done

begin 'Where Docker can use IPv6, it stays on'
install "${answers[@]}" --yes
expect_status 0
expect_setting EDGE_IPV6 true
expect_not_said 'IPv6'
grep -q '^docker network rm ' "$calls" || fail 'it left the network of its check behind'
passed

begin 'Where the kernel has no IPv6, it is turned off, and Reimbear starts'
echo 'Error response from daemon: Cannot read IPv6 setup for bridge br-1: open /proc/sys/net/ipv6/conf/br-1/disable_ipv6: no such file or directory' >"$state/network-error"
install "${answers[@]}" --yes
expect_status 0
expect_started
expect_setting EDGE_IPV6 false
expect_said 'without IPv6'
expect_said 'docs/self-hosting.md#ipv6'
passed

begin 'Another error of Docker does not turn IPv6 off'
echo 'Error response from daemon: all predefined address pools have been fully subscribed' >"$state/network-error"
install "${answers[@]}" --yes
expect_status 0
expect_setting EDGE_IPV6 true
passed

begin 'The Compose plugin is missing'
: >"$state/no-compose"
install "${answers[@]}" --yes
expect_status 1
expect_said 'Compose plugin'
expect_untouched
passed

begin 'The Buildx plugin is missing'
: >"$state/no-buildx"
install "${answers[@]}" --yes
expect_status 1
expect_said 'Buildx plugin'
expect_untouched
passed

begin 'Docker does not see the folder'
: >"$state/unseen-folder"
install "${answers[@]}" --yes
expect_status 1
expect_said 'Docker cannot see the folder'
expect_said '#on-your-own-computer'
expect_untouched
passed

begin 'Little memory and little disk are warnings'
echo "1000000000 $work" >"$state/docker-info"
mv "$bin/df" "$work/df"
printf '#!/bin/sh\necho Filesystem\necho "/dev/sda1 9000000 8000000 1000000 89%% /"\n' >"$bin/df"
chmod +x "$bin/df"
install "${answers[@]}" --yes
mv "$work/df" "$bin/df"
expect_status 0
expect_said '2 GB of memory'
expect_said '5 GB'
expect_started
passed

begin 'A port is taken'
python3 -c '
import socket, sys, time
server = socket.create_server(("127.0.0.1", 0))
print(server.getsockname()[1], flush=True)
time.sleep(60)' >"$work/port" &
listener=$!
until [ -s "$work/port" ]; do sleep 0.1; done
ports=("HTTP_PORT=$(cat "$work/port")" HTTPS_PORT=28843)
install "${answers[@]}" --yes
expect_status 1
expect_said "Port $(cat "$work/port") is already used"
expect_untouched
passed

begin 'A port taken by this very installation is not in the way'
echo "proxy|running|Up 2 minutes|$copy" >"$state/containers"
install "${answers[@]}" --yes
expect_status 0
expect_started
kill "$listener"
wait "$listener" 2>/dev/null || true
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
passed

begin 'Another folder holds the installation'
mkdir -p "$work/other"
echo "app|running|Up 2 minutes (healthy)|$work/other" >"$state/containers"
install "${answers[@]}" --yes
expect_status 1
expect_said "$work/other"
expect_untouched
passed

begin 'The database of an earlier installation is there without its secrets'
echo 'reimbear_db_data' >"$state/volumes"
install "${answers[@]}" --yes
expect_status 1
expect_said 'secrets'
expect_untouched
passed

begin 'A port that is not a number from 1 to 65535 is refused'
for port in https 0 65536 99999 128843; do
  ports=(HTTP_PORT=28480 "HTTPS_PORT=$port")
  install "${answers[@]}" --yes
  expect_status 1
  expect_said 'HTTPS_PORT'
  expect_untouched
done
passed

begin 'A port above 65535 is refused in .env too'
ports=(HTTP_PORT= HTTPS_PORT=)
for port in 65536 127.0.0.1:70000 '[::1]:99999'; do
  sed "s/^HTTP_PORT=.*/HTTP_PORT=$port/" "$copy/.env.example" >"$copy/.env"
  cp "$copy/.env" "$work/env"
  install "${answers[@]}" --yes
  expect_status 1
  expect_said "$port"
  expect_said 'from 1 to 65535'
  expect_not_started
  cmp -s "$work/env" "$copy/.env" || fail 'it changed .env'
done
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
passed

# --- The shell and the folder --------------------------------------------------------------------------------------

begin 'Started with another shell, it goes on with Bash'
for shell in sh dash zsh; do
  command -v "$shell" >/dev/null || continue
  rm -f "$state/started"
  status=0
  in_clean_environment "$(command -v "$shell")" "$copy/infra/install.sh" "${answers[@]}" --yes >"$output" 2>&1 \
    </dev/null || status=$?
  expect_status 0
  expect_started
done
passed

begin 'Without Bash, it says so and nothing else'
mkdir -p "$work/nothing-here"
# On some systems, such as macOS, "sh" is Bash.
other_shell=''
for shell in sh dash zsh; do
  # shellcheck disable=SC2016 # The variable belongs to the other shell.
  if command -v "$shell" >/dev/null && [ -z "$("$shell" -c 'echo "${BASH_VERSION:-}"')" ]; then
    other_shell=$(command -v "$shell")
    break
  fi
done
without_bash() {
  status=0
  (cd "$work" && exec env -i PATH="$work/nothing-here" "$@" "${answers[@]}" --yes) >"$output" 2>&1 </dev/null || status=$?
  expect_status 1
  expect_said 'needs Bash'
  [ "$(wc -l <"$output")" -eq 1 ] || fail 'it said something else too'
  expect_untouched
}
if [ -n "$other_shell" ]; then without_bash "$other_shell" "$copy/infra/install.sh"; fi
# shellcheck disable=SC2016 # The variable belongs to the other shell.
if [ -z "$(/bin/sh -c 'echo "${BASH_VERSION:-}"')" ]; then without_bash "$copy/infra/install.sh"; fi
passed

begin 'CDPATH does not lead it to another folder'
mkdir -p "$work/decoy/infra"
stand=$copy
ports+=("CDPATH=$work/decoy:$copy")
status=0
in_clean_environment infra/install.sh "${answers[@]}" --yes >"$output" 2>&1 </dev/null || status=$?
expect_status 0
expect_started
expect_setting SITE_ADDRESS expenses.example.com
stand=$work
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
passed

begin 'The pointers to the guide lead to it from the folder where the person stands'
ln -s "$work" "$work/link"
for stand in "$work" "$work/link" "$copy" "$copy/infra" "$bin"; do
  install "${answers[@]}" --yes
  expect_status 0
  pointer=$(sed -n 's/^  1\. Set up the backups: \(.*\)#backup-and-restore$/\1/p' "$output")
  (cd "$stand" && [ -f "$pointer" ]) || fail "from $stand, there is no ${pointer:-guide}"
  expect_said "see $pointer#email"
done
# From above it, the short path.
stand=$work
install "${answers[@]}" --yes
expect_said ' a folder/reimbear/docs/self-hosting.md#email'
passed

# --- Options -------------------------------------------------------------------------------------------------------

begin 'An unknown option stops it with the usage'
install --adress expenses.example.com
expect_status 2
expect_said '--adress'
expect_said 'Usage: infra/install.sh'
expect_untouched
passed

begin 'An option without its value stops it with the usage'
install --yes --address
expect_status 2
expect_said 'Usage: infra/install.sh'
expect_untouched
passed

begin 'An option takes its value after an equals sign too'
echo 'smtps://user:long-password@smtp.example.com' >"$work/smtp"
install --address=expenses.example.com --mail-from=reimbear@example.com "--smtp-url-file=$work/smtp" --yes
expect_status 0
expect_setting SITE_ADDRESS expenses.example.com
expect_setting MAIL_FROM reimbear@example.com
expect_mail_server 'smtps://user:long-password@smtp.example.com'
passed

begin 'A password in the wrong place is not shown'
address=smtps://user:long-password@smtp.example.com
for given in "--smtp-url-file $address" "--smtp-url-file=$address" '--smtp-url-file long-password' \
  "--smtp-url=$address" "--smtp-url $address" "$address" long-password -plong-password '--password=long-password' \
  '--yes=long-password' '--help=long-password' "--address $address" "--address=$address" "--mail-from=$address"; do
  # shellcheck disable=SC2086 # One argument for each word.
  install "${answers[@]}" --yes $given
  expect_status 2
  expect_not_said 'long-pass'
  expect_untouched
done
passed

begin 'A missing answer without a terminal stops it with the usage'
for given in '--mail-from reimbear@example.com --yes' '--address localhost --yes' \
  '--address localhost --mail-from reimbear@example.com'; do
  # shellcheck disable=SC2086 # One argument for each word.
  install $given
  expect_status 2
  expect_said 'Usage: infra/install.sh'
  expect_untouched
done
passed

begin 'A wrong value of an option is refused'
for address in https://expenses.example.com expenses.example.com/app expenses.example.com:8443 192.0.2.4 expenses \
  Expenses.example.com 'expenses example.com' -a.example.com 'a.example.com;id' ''; do
  install --address "$address" --mail-from reimbear@example.com --yes
  expect_status 2
  expect_untouched
done
# shellcheck disable=SC2016 # The dollar sign is part of the wrong answer.
for sender in reimbear reimbear@ @example.com 'reimbear @example.com' reimbear@example 'a$b@example.com'; do
  install --address expenses.example.com --mail-from "$sender" --yes
  expect_status 2
  expect_untouched
done
passed

begin 'A wrong file with the address of the mail server is refused, and is not shown'
for address in 'http://user:long-password@smtp.example.com' 'smtps://user:long-pass@word@smtp.example.com' \
  'smtps://user:long-password%@smtp.example.com' 'smtps://user:long-password' $'smtps://smtp.example.com\nlong-password' \
  'smtp://user:long-password@smtp.example.com?ignoreTLS=true' 'smtps://user:long-password@smtp.example.com:65536' \
  'smtp://user:long-password@smtp.example.com:99999/' 'smtps://smtp.example.com:70000' ''; do
  printf '%s\n' "$address" >"$work/smtp"
  install "${answers[@]}" --yes --smtp-url-file "$work/smtp"
  expect_status 2
  expect_not_said 'long-pass'
  expect_untouched
done
install "${answers[@]}" --yes --smtp-url-file "$work/nothing"
expect_status 2
expect_said 'cannot be read'
expect_untouched
passed

# --- An installation -----------------------------------------------------------------------------------------------

begin 'It installs without questions, with a private umask and a space in the path'
# As "git clone" leaves the files of a user whose umask is 077.
chmod -R go-rwx "$copy"
password='long%40password'
echo "smtps://reimbear:$password@smtp.example.com:465" >"$work/smtp"
(umask 077 && cd "$work" && install "${answers[@]}" --smtp-url-file smtp --yes && echo "$status" >"$work/status")
status=$(cat "$work/status")
expect_status 0
expect_started
expect_setting SITE_ADDRESS expenses.example.com
expect_setting PUBLIC_URL https://expenses.example.com:28843
expect_setting MAIL_FROM reimbear@example.com
expect_setting HTTP_PORT 28480
expect_setting HTTPS_PORT 28843
expect_setting SIGNUPS closed
expect_setting SECRETS_DIR ./secrets
expect_mail_server "smtps://reimbear:$password@smtp.example.com:465"
expect_nowhere "$password"
closed=$(find "$copy/infra/db-init/10-owner.sh" "$copy/apps" "$copy/packages" "$copy/package.json" \
  "$copy/LICENSE" ! -perm -044)
[ -z "$closed" ] || fail "the containers cannot read $closed"
[ "$(mode_of "$copy/apps/api")" = drwxr-xr-x ] || fail 'the containers cannot enter apps/api'
[ "$(mode_of "$copy/secrets")" = drwx------ ] || fail 'the secrets folder is open'
[ "$(mode_of "$copy/secrets/smtp_url")" = -rw-r--r-- ] || fail 'the containers cannot read secrets/smtp_url'
expect_said 'https://expenses.example.com:28843'
expect_said "$(cat "$copy/secrets/setup_token")"
expect_said 'docs/self-hosting.md#backup-and-restore'
expect_said 'docs/self-hosting.md#copy-the-secrets-folder'
expect_not_said 'does not point'
grep -q '^docker compose up --detach --build --wait .*--force-recreate' "$calls" || fail 'it started Reimbear with another command'
if grep -q $'\033' "$output"; then fail 'there are colours in a file'; fi
passed

begin 'Private files among the code and a secrets folder under infra stay closed all along'
chmod -R go-rwx "$copy"
mkdir -p "$copy/infra/secrets" "$copy/apps/private folder" "$copy/apps/api/node_modules"
cp "$copy/.env.example" "$copy/.env"
echo 'SECRETS_DIR=./infra/secrets' >>"$copy/.env"
echo 'smtps://smtp.example.com' >"$copy/infra/secrets/smtp_url"
private=("$copy/apps/api/.env" "$copy/infra/backup.key" "$copy/apps/private folder/notes" "$copy/infra/secrets"
  "$copy/apps/private folder" "$copy/apps/api/node_modules")
touch "${private[@]:0:3}"
chmod 600 "${private[@]:0:3}"
chmod 700 "${private[@]:3}"
printf '%s\n' "${private[@]}" >"$state/watched"
install "${answers[@]}" --yes
expect_status 0
expect_started
expect_not_said 'WARNING'
[ -s "$state/modes" ] || fail 'no mode was written down'
opened=$(grep -vE '^(-rw-|drwx)------' "$state/modes" | sort -u || true)
[ -z "$opened" ] || fail "it opened $opened"
for file in "${private[@]}"; do
  case $(mode_of "$file") in
    ????------) ;;
    *) fail "it left $file open" ;;
  esac
done
[ "$(mode_of "$copy/apps/api/package.json")" = -rw-r--r-- ] || fail 'the containers cannot read the code'
passed

begin 'Without the list of Git, it opens what the containers mount, and says so'
rm -rf "$copy/.git"
chmod -R go-rwx "$copy"
install "${answers[@]}" --yes
expect_status 0
expect_said 'Git does not know this folder'
case $(mode_of "$copy/infra/db-init/10-owner.sh") in
  -r??r--r--) ;;
  *) fail 'the containers cannot read infra/db-init/10-owner.sh' ;;
esac
[ "$(mode_of "$copy/apps/api/package.json")" = -rw------- ] || fail 'it opened a file that Git does not know'
passed

begin 'It warns when others can read the file with the address of the mail server'
echo 'smtps://user:long-password@smtp.example.com' >"$work/smtp"
for mode in 644 640 604; do
  chmod "$mode" "$work/smtp"
  install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
  expect_status 0
  expect_said "may be able to read $work/smtp"
  expect_said "chmod 600 $work/smtp"
  expect_not_said 'long-password'
done
chmod 600 "$work/smtp"
install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
expect_status 0
expect_not_said 'may be able to read'
passed

begin 'On an installation that works, it says so and changes nothing'
install "${answers[@]}" --yes
expect_status 0
printf '%s\n' "app|running|Up 2 minutes (healthy)|$copy" "proxy|running|Up 2 minutes|$copy" >"$state/containers"
rm "$state/started"
before=$(cd "$copy" && ls -lR . .env secrets && cat .env secrets/*)
install --address other.example.com --mail-from other@example.com --yes
expect_status 0
expect_said 'already'
expect_not_started
[ "$(cd "$copy" && ls -lR . .env secrets && cat .env secrets/*)" = "$before" ] || fail 'it changed a file'
install
expect_status 0
passed

begin 'An installation from before the role of the owner is refused, and not changed'
mkdir "$copy/secrets"
echo 'postgres://postgres:long-password@db:5432/reimbear' >"$copy/secrets/owner_database_url"
install "${answers[@]}" --yes
expect_status 1
expect_said 'owner_database_url still names the superuser'
expect_not_said 'long-password'
expect_not_started
[ "$(ls "$copy/secrets")" = owner_database_url ] || fail 'it created other secrets'
passed

begin 'A second run on a stopped installation keeps every secret and setting'
echo 'smtp://user:long-password@smtp.example.com:587' >"$work/smtp"
install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
expect_status 0
sed -e 's/^LOG_LEVEL=.*/LOG_LEVEL=debug/' -e 's/^MAIL_FROM=.*/MAIL_FROM=Expenses <expenses@example.com>/' \
  "$copy/.env" >"$work/env"
cp "$work/env" "$copy/.env"
kept=$(secrets_of_copy)
install --yes
expect_status 0
cmp -s "$work/env" "$copy/.env" || fail 'it changed .env'
[ "$(secrets_of_copy)" = "$kept" ] || fail 'it changed a secret'
expect_mail_server 'smtp://user:long-password@smtp.example.com:587'
passed

begin 'A link in the place of the new settings is not followed'
for target in "$work/precious" "$work/missing"; do
  rm -f "$copy/.env"
  echo 'precious' >"$work/precious"
  ln -s "$target" "$copy/.env.new"
  install "${answers[@]}" --yes
  expect_status 0
  [ "$(cat "$work/precious")" = precious ] || fail 'it wrote through the link'
  [ ! -e "$work/missing" ] || fail 'it made the file that the link names'
  [ ! -L "$copy/.env" ] || fail 'the settings are a link'
  expect_setting SITE_ADDRESS expenses.example.com
done
passed

begin 'It does not replace a setting or a mail server that is there without asking'
install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
expect_status 0
rm "$state/started"
cp "$copy/.env" "$work/env"
install --address other.example.com --yes
expect_status 1
expect_said 'SITE_ADDRESS=expenses.example.com'
install --mail-from other@example.com --yes
expect_status 1
expect_said 'MAIL_FROM=reimbear@example.com'
echo 'smtps://smtp.example.org' >"$work/other-smtp"
install --smtp-url-file "$work/other-smtp" --yes
expect_status 1
expect_said 'secrets/smtp_url'
expect_not_started
cmp -s "$work/env" "$copy/.env" || fail 'it changed .env'
expect_mail_server 'smtp://user:long-password@smtp.example.com:587'
passed

begin 'It does not replace the ports that a person wrote without asking'
sed -e 's/^HTTP_PORT=.*/HTTP_PORT=127.0.0.1:28480/' -e 's/^HTTPS_PORT=.*/HTTPS_PORT=127.0.0.1:28843/' \
  "$copy/.env.example" >"$copy/.env"
cp "$copy/.env" "$work/env"
# The same number on every address is not the same setting.
for given in 'HTTP_PORT=28480 HTTPS_PORT=' 'HTTP_PORT= HTTPS_PORT=28843' 'HTTP_PORT=28481 HTTPS_PORT=28844'; do
  # shellcheck disable=SC2206 # One variable for each word.
  ports=($given)
  install "${answers[@]}" --yes
  expect_status 1
  expect_said '_PORT=127.0.0.1:28'
  expect_not_started
  [ ! -e "$copy/secrets" ] || fail 'it created the secrets folder'
  cmp -s "$work/env" "$copy/.env" || fail 'it changed .env'
done
ports=(HTTP_PORT= HTTPS_PORT=)
install "${answers[@]}" --yes
expect_status 0
expect_setting HTTP_PORT 127.0.0.1:28480
expect_setting HTTPS_PORT 127.0.0.1:28843
expect_setting PUBLIC_URL https://expenses.example.com:28843
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
passed

# --- Failures and interruptions ------------------------------------------------------------------------------------

begin 'A start that fails says where to read why, and the next run finishes'
echo 'dependency failed to start: container reimbear-db-1 is unhealthy' >"$state/up-error"
install "${answers[@]}" --yes
expect_status 1
expect_said 'starting Reimbear'
expect_said 'docker compose logs'
kept=$(secrets_of_copy)
rm "$state/up-error"
echo 'reimbear_db_data' >"$state/volumes"
install --yes
expect_status 0
expect_started
[ "$(secrets_of_copy)" = "$kept" ] || fail 'the second run changed a secret'
passed

begin 'A database that did not finish its first start, and holds nothing, is made again'
install "${answers[@]}" --yes
echo 'reimbear_db_data' >"$state/volumes"
echo "db|running|Up 2 minutes (unhealthy)|$copy" >"$state/containers"
echo 0 >"$state/database"
install --yes
expect_status 0
[ ! -e "$state/volumes" ] || fail 'the unfinished database is still there'
passed

begin 'A database that holds something is never removed'
install "${answers[@]}" --yes
echo 'reimbear_db_data' >"$state/volumes"
echo "db|running|Up 2 minutes (healthy)|$copy" >"$state/containers"
echo 1 >"$state/database"
install --yes
expect_status 0
[ -e "$state/volumes" ] || fail 'the database was removed'
passed

begin 'Ctrl-C while Reimbear starts leaves something that the next run finishes'
: >"$state/interrupt"
install "${answers[@]}" --yes
expect_status 130
expect_said 'starting Reimbear'
expect_said 'install.sh again'
rm "$state/interrupt"
install "${answers[@]}" --yes
expect_status 0
expect_started
passed

# The installer is killed at one of its calls, at several places from the first to the last. Whatever is there then,
# the next run must finish the installation and keep the secrets that exist.
begin 'It can be killed at any moment'
password=long-password
echo "smtps://reimbear:$password@smtp.example.com:465" >"$work/smtp"
echo 0 >"$state/stop-at"
install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
expect_status 0
total=$(($(wc -l <"$state/count")))
[ "$total" -gt 40 ] || fail "only $total calls were counted"
at=1
while [ "$at" -lt "$total" ]; do
  begin "It is killed at call $at of $total"
  tests=$((tests - 1))
  echo "$at" >"$state/stop-at"
  status=0
  # shellcheck disable=SC2016 # The inner shell writes down its own identifier, which the installer then takes.
  in_clean_environment bash -c 'echo "$$" >"$0"; exec "$@"' "$state/pid" "$copy/infra/install.sh" "${answers[@]}" \
    --smtp-url-file "$work/smtp" --yes >"$output" 2>&1 </dev/null || status=$?
  [ "$status" -ne 0 ] || fail 'it was not killed'
  # The last processes of a pipe that lost its reader may still be ending.
  sleep 0.1
  rm "$state/stop-at"
  kept=$(secrets_of_copy)
  install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
  expect_status 0
  expect_started
  while IFS= read -r line; do
    [ -z "$line" ] || grep -qxF -- "$line" <<<"$(secrets_of_copy)" || fail "the next run changed a secret: $line"
  done <<<"$kept"
  [ "$(secrets_of_copy | wc -l)" -eq 8 ] || fail 'a secret is missing'
  expect_setting SITE_ADDRESS expenses.example.com
  expect_setting PUBLIC_URL https://expenses.example.com:28843
  expect_mail_server "smtps://reimbear:$password@smtp.example.com:465"
  left=$(find "$copy" -name '*.new*')
  [ -z "$left" ] || fail "it left $left"
  at=$((at + 3))
done
test_name='It can be killed at any moment'
passed

# --- The name ------------------------------------------------------------------------------------------------------

begin 'A name that does not exist yet is said, and the installation goes on'
rm "$state/names"
install "${answers[@]}" --yes
expect_status 0
expect_said 'expenses.example.com does not exist yet'
expect_said '203.0.113.7'
expect_said_at_end 'expenses.example.com does not exist yet'
expect_started
passed

begin 'A name that points elsewhere is said, and the installation goes on'
echo '198.51.100.9    STREAM expenses.example.com' >"$state/names"
install "${answers[@]}" --yes
expect_status 0
expect_said 'expenses.example.com does not point to this server'
expect_said '198.51.100.9'
expect_said '203.0.113.7'
expect_said_at_end 'expenses.example.com does not point to this server'
expect_started
passed

begin 'A name that became right during the installation is not said again'
echo '198.51.100.9    STREAM expenses.example.com' >"$state/names"
echo '203.0.113.7     STREAM expenses.example.com' >"$state/names-later"
install "${answers[@]}" --yes
expect_status 0
[ "$(grep -c 'does not point to this server' "$output")" -eq 1 ] || fail 'it was not said once'
passed

begin 'Behind a router, the public address is not known, and the person is asked to compare'
echo '    inet 10.0.0.5/24 brd 10.0.0.255 scope global eth0' >"$state/own-addresses"
install "${answers[@]}" --yes
expect_status 0
expect_said 'expenses.example.com points to 203.0.113.7'
expect_not_said 'does not point'
expect_not_said '10.0.0.5'
passed

begin 'An address of another kind says nothing about the one the name points to'
printf '%s\n' '    inet 10.0.0.5/24 scope global eth0' '    inet6 2001:db8::1/64 scope global' >"$state/own-addresses"
install "${answers[@]}" --yes
expect_status 0
expect_said 'expenses.example.com points to 203.0.113.7'
expect_not_said 'does not point'
passed

begin 'A name that the server gives to itself says nothing about the outside'
echo '127.0.1.1       STREAM expenses.example.com' >"$state/names"
install "${answers[@]}" --yes
expect_status 0
expect_said 'Check where expenses.example.com leads'
expect_not_said 'does not point'
passed

# --- Questions -----------------------------------------------------------------------------------------------------

# A space at each end, everything that means something in an address or to a shell, and a letter outside ASCII.
password=" p@:/%w \"o'r\\d\$HOME?#é "
encoded='%20p%40%3A%2F%25w%20%22o%27r%5Cd%24HOME%3F%23%C3%A9%20'

begin 'It asks, gives a second chance after each wrong answer, and keeps the password intact and hidden'
new_conversation
says 'Address: ' 'https://expenses.example.com'
says 'without https://' 'expenses'
says 'Address: ' 'expenses.example.com'
says 'Sender: ' 'reimbear'
says 'Sender: ' 'reimbear@example.com'
says 'Host' 'localhost'
says 'Host' 'smtp.example.com'
says 'only the example' 'mail.example.net'
says 'Port' 'mail'
says 'Port' '70000'
says 'Port' ''
says 'User' 'reimbear@example.com'
says 'Password' 'short'
says 'at least 8 characters' "$password"
says 'Is this right?' 'maybe'
says 'Is this right?' 'yes'
install_at_terminal
expect_status 0
expect_started
expect_setting SITE_ADDRESS expenses.example.com
expect_setting MAIL_FROM reimbear@example.com
expect_mail_server "smtps://reimbear%40example.com:$encoded@mail.example.net:465"
expect_said 'Mail server  mail.example.net:465, user reimbear@example.com'
expect_nowhere "$password"
expect_nowhere "$encoded"
expect_not_said 'short'
passed

begin 'After a no, it asks again and keeps the earlier answers at hand'
new_conversation
says 'Address: ' 'wrong.example.com'
says 'Sender: ' 'reimbear@example.com'
says 'Host' 'mail.example.net'
says 'Port' '587'
says 'User' 'reimbear'
says 'Password' "$password"
says 'Is this right?' 'no'
says 'Address [wrong.example.com]: ' 'expenses.example.com'
says 'Sender [reimbear@example.com]: ' ''
says 'Press Enter to keep mail.example.net:587' ''
says 'Mail server  mail.example.net:587, user reimbear' ''
says 'Is this right?' 'y'
install_at_terminal
expect_status 0
expect_setting SITE_ADDRESS expenses.example.com
expect_setting PUBLIC_URL https://expenses.example.com:28843
expect_setting MAIL_FROM reimbear@example.com
expect_mail_server "smtp://reimbear:$encoded@mail.example.net:587"
expect_nowhere "$password"
expect_nowhere "$encoded"
passed

begin 'After a no, another mail server takes the place of the first'
new_conversation
says 'Host' 'mail.example.net'
says 'Port' '587'
says 'User' ''
says 'Is this right?' 'no'
says 'Address [expenses.example.com]: ' ''
says 'Sender [reimbear@example.com]: ' ''
says 'Host' 'smtp.example.org'
says 'Port' ''
says 'User' ''
says 'Is this right?' 'yes'
install_at_terminal "${answers[@]}"
expect_status 0
expect_mail_server 'smtps://smtp.example.org:465'
passed

begin 'The summary shows the user of the mail server as it is written, and never a character that cannot be seen'
for user in 'a%40b=a@b' 'back%5Cslash=back\slash' 'esc%1B%5B2J=esc%1B%5B2J'; do
  echo "smtps://${user%%=*}:long-password@mail.example.net:465" >"$work/smtp"
  rm -rf "$copy/secrets"
  install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
  expect_status 0
  expect_said "Mail server  mail.example.net:465, user ${user#*=}"
  expect_not_said 'long-password'
done
passed

begin 'At a terminal, a setting that is there is replaced only after a no and a yes'
install "${answers[@]}" --smtp-url-file "$work/smtp" --yes
expect_status 0
new_conversation
says 'Is this right?' 'no'
says 'Address [expenses.example.com]: ' 'other.example.com'
says 'Sender [reimbear@example.com]: ' ''
says 'Host' ''
says 'Is this right?' 'yes'
install_at_terminal
expect_status 0
expect_setting SITE_ADDRESS other.example.com
expect_setting PUBLIC_URL https://other.example.com:28843
expect_mail_server "$(cat "$work/smtp")"
passed

begin 'At a terminal, it asks only for what the options leave out, and says what they replace'
install "${answers[@]}" --yes
expect_status 0
new_conversation
says 'Host' ''
says 'instead of expenses.example.com' ''
says 'Is this right?' 'yes'
install_at_terminal --address other.example.com
expect_status 0
expect_not_said 'Address: '
expect_not_said 'Sender: '
expect_setting SITE_ADDRESS other.example.com
passed

begin 'At a terminal, it says which ports it replaces before the yes'
sed -e 's/^HTTP_PORT=.*/HTTP_PORT=127.0.0.1:28480/' -e 's/^HTTPS_PORT=.*/HTTPS_PORT=127.0.0.1:28843/' \
  "$copy/.env.example" >"$copy/.env"
cp "$copy/.env" "$work/env"
ports=(HTTP_PORT=28481 HTTPS_PORT=28844)
new_conversation
says 'Host' ''
says '28844, instead of 127.0.0.1:28843' '^C'
install_at_terminal "${answers[@]}"
[ "$status" -ne 0 ] || fail 'it went on after Ctrl-C'
expect_said '28481, instead of 127.0.0.1:28480'
cmp -s "$work/env" "$copy/.env" || fail 'it changed .env before the yes'
new_conversation
says 'Host' ''
says 'Is this right?' 'yes'
install_at_terminal "${answers[@]}"
expect_status 0
expect_setting HTTP_PORT 28481
expect_setting HTTPS_PORT 28844
expect_setting PUBLIC_URL https://expenses.example.com:28844
ports=(HTTP_PORT=28480 HTTPS_PORT=28843)
passed

begin 'A trial on this machine needs an address and nothing else'
new_conversation
says 'Address: ' 'localhost'
says 'Sender [reimbear@localhost]: ' ''
says 'Host' ''
says 'Is this right?' 'yes'
install_at_terminal
expect_status 0
expect_setting SITE_ADDRESS localhost
expect_setting PUBLIC_URL https://localhost:28843
expect_mail_server 'smtp://localhost:25'
expect_said 'docs/self-hosting.md#email'
expect_said 'docs/self-hosting.md#on-your-own-computer'
expect_not_said 'does not exist yet'
passed

for key in '^C' '^D'; do
  begin "$key at a question changes nothing"
  new_conversation
  says 'Address: ' 'expenses.example.com'
  says 'Sender: ' 'reimbear@example.com'
  says 'Host' 'mail.example.net'
  says 'Port' ''
  says 'User' 'reimbear'
  says 'Password' "$key"
  install_at_terminal
  [ "$status" -ne 0 ] || fail 'it ended as if all was well'
  expect_said 'Nothing was changed'
  expect_untouched
  passed
done

printf '\n%s tests of the installer passed.\n' "$tests"
