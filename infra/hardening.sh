#!/usr/bin/env bash
#
# Checks the hardening of a running Reimbear stack. Every check prints one line. The script exits non-zero when
# at least one check fails.
#
# Usage: infra/hardening.sh
#
# The stack is the Compose project named by COMPOSE_PROJECT_NAME (default: reimbear). Nothing in it is changed.
# To test the network from the Docker host and to read the mode of the secrets folder there, short-lived containers
# are started from the database image.
#
# Needs: Docker, and the usual shell tools (awk, grep, gzip, od, sort, tar).

set -euo pipefail

project=${COMPOSE_PROJECT_NAME:-reimbear}
failures=0
scratch=''

cleanup() {
  if [ -n "$scratch" ]; then rm -rf "$scratch"; fi
}
trap cleanup EXIT

ok() { printf 'ok    %s\n' "$1"; }
fail() {
  printf 'FAIL  %s\n' "$1" >&2
  failures=$((failures + 1))
}

# Reports one check: the description, then the command whose success means that the check holds.
check() {
  local description=$1
  shift
  if "$@"; then ok "$description"; else fail "$description"; fi
}

field() { docker inspect --format "$2" "$1"; }

stack_containers() {
  docker ps --all --quiet --no-trunc --filter "label=com.docker.compose.project=$project" "$@"
}

container_of() { stack_containers --filter "label=com.docker.compose.service=$1" | head -n 1; }

containers=$(stack_containers)
if [ -z "$containers" ]; then
  echo "No container of the Compose project \"$project\" exists. Start the stack before checking it." >&2
  exit 1
fi

proxy=$(container_of proxy)
app=$(container_of app)
db=$(container_of db)

# --- Secret values -------------------------------------------------------------------------------------------------

# Prints one line for each secret value to look for: the content of every file mounted under /run/secrets. For
# a URL, the line is its password, since that is the secret part and it could leak without the rest of the URL.
# Values under 8 characters are left out: they would match by chance.
secret_values() {
  local id destination value userinfo
  local url_with_userinfo='^[a-z][a-z0-9+.-]*://([^/@]*)@'
  local url='^[a-z][a-z0-9+.-]*://'
  for id in $containers; do
    for destination in $(field "$id" '{{range .Mounts}}{{println .Destination}}{{end}}' | grep '^/run/secrets/' || true); do
      value=$(docker exec "$id" cat "$destination" 2>/dev/null) || continue
      if [[ $value =~ $url_with_userinfo ]]; then
        userinfo=${BASH_REMATCH[1]}
        case $userinfo in
          *:*) value=${userinfo#*:} ;;
          *) continue ;;
        esac
      elif [[ $value =~ $url ]]; then
        continue
      fi
      if [ "${#value}" -ge 8 ]; then printf '%s\n' "$value"; fi
    done
  done
}

secrets=$(secret_values | sort -u)

# Counts the lines of standard input that hold a secret value. The whole input is read, on purpose: a reader that
# stops at the first match would break the pipe, and the failure could be mistaken for "no match".
count_secrets() {
  LC_ALL=C grep --text --count --fixed-strings --file <(printf '%s\n' "$secrets") || true
}

# --- Docker sockets ------------------------------------------------------------------------------------------------

# Prints the paths where the socket of a Docker daemon is: the usual ones, and the one that the docker command of
# this machine talks to, which is elsewhere with rootless Docker, Docker Desktop or Colima.
daemon_socket_paths() {
  local endpoint context
  context=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)
  printf '%s\n' /var/run/docker.sock /run/docker.sock
  for endpoint in "${DOCKER_HOST:-}" "$context"; do
    case $endpoint in
      unix://*) printf '%s\n' "${endpoint#unix://}" ;;
    esac
  done
}

daemon_sockets=$(daemon_socket_paths | sort -u)

# --- Checks on one container ---------------------------------------------------------------------------------------

is_running() { [ "$(field "$1" '{{.State.Running}}')" = true ]; }

has_read_only_root() { [ "$(field "$1" '{{.HostConfig.ReadonlyRootfs}}')" = true ]; }

is_unprivileged() { [ "$(field "$1" '{{.HostConfig.Privileged}}')" = false ]; }

drops_all_capabilities() {
  local dropped
  dropped=$(field "$1" '{{range .HostConfig.CapDrop}}{{println .}}{{end}}')
  grep --quiet --ignore-case --line-regexp 'ALL' <<<"$dropped"
}

# Only the proxy may be given a capability, and only the one that lets it listen on ports under 1024.
adds_no_capability() {
  local id=$1 service=$2 added
  added=$(field "$id" '{{range .HostConfig.CapAdd}}{{println .}}{{end}}' | sed 's/^CAP_//' | tr '[:lower:]' '[:upper:]')
  [ -z "$added" ] || { [ "$service" = proxy ] && [ "$added" = NET_BIND_SERVICE ]; }
}

# The value of a field in /proc/1/status: what the kernel says about the main process of the container.
process_status() { docker exec "$1" cat /proc/1/status 2>/dev/null | awk -v key="$2:" '$1 == key { print $2 }'; }

# A capability set, as the kernel reports it, is empty. The proxy may hold NET_BIND_SERVICE (bit 10).
capability_set_is_allowed() {
  local id=$1 service=$2 set=$3 hex
  hex=$(process_status "$id" "$set")
  [ -n "$hex" ] || return 1
  [ $((16#$hex)) -eq 0 ] || { [ "$service" = proxy ] && [ $((16#$hex)) -eq $((1 << 10)) ]; }
}

holds_no_capability() {
  capability_set_is_allowed "$1" "$2" CapBnd && capability_set_is_allowed "$1" "$2" CapPrm &&
    capability_set_is_allowed "$1" "$2" CapEff
}

forbids_new_privileges() {
  local options
  options=$(field "$1" '{{range .HostConfig.SecurityOpt}}{{println .}}{{end}}')
  grep --quiet --extended-regexp --line-regexp 'no-new-privileges(:true)?' <<<"$options" &&
    [ "$(process_status "$1" NoNewPrivs)" = 1 ]
}

has_memory_limit() { [ "$(field "$1" '{{.HostConfig.Memory}}')" -gt 0 ]; }

has_process_limit() {
  local limit
  limit=$(field "$1" '{{if .HostConfig.PidsLimit}}{{.HostConfig.PidsLimit}}{{else}}0{{end}}')
  [ "$limit" -gt 0 ]
}

# Both what was asked for and what the main process really runs as.
runs_as_non_root() {
  local user uid
  user=$(field "$1" '{{.Config.User}}')
  user=${user%%:*}
  uid=$(process_status "$1" Uid)
  [ -n "$user" ] && [ "$user" != root ] && [ "$user" != 0 ] && [ -n "$uid" ] && [ "$uid" -ne 0 ]
}

# Prints four lines for every mount of the container: its type, the name of its volume (empty for anything but a
# volume), where it comes from on the Docker host, and where it is in the container.
mounts() {
  field "$1" '{{range .Mounts}}{{println .Type}}{{println .Name}}{{println .Source}}{{println .Destination}}{{end}}'
}

# The path is the socket of a Docker daemon, or a folder that such a socket is in: "/", "/run", "/var/run" and so
# on. A container that is given such a folder is given the socket with it.
holds_daemon_socket() {
  local path=$1 socket
  case $path in
    /*) ;;
    *) return 1 ;;
  esac
  while [ "$path" != / ] && [ "${path%/}" != "$path" ]; do path=${path%/}; done
  [ "$path" != / ] || return 0
  while IFS= read -r socket; do
    case $socket in
      "$path" | "$path"/*) return 0 ;;
    esac
  done <<<"$daemon_sockets"
  return 1
}

# Prints the folder of the host that a volume is an alias for, or nothing for a volume that Docker keeps itself.
volume_device() {
  docker volume inspect --format '{{with .Options}}{{index . "device"}}{{end}}' "$1" </dev/null
}

# No mount comes from the socket of a Docker daemon or from a folder above it, and none has the name of the socket.
# A volume counts too: it can be an alias for a folder of the host, which is then looked at.
mounts_no_docker_socket() {
  local id=$1 list type name source destination device
  list=$(mounts "$id") || return 1
  while IFS= read -r type && IFS= read -r name && IFS= read -r source && IFS= read -r destination; do
    case "$source $destination" in
      *docker.sock*) return 1 ;;
    esac
    ! holds_daemon_socket "$source" || return 1
    if [ "$type" = volume ] && [ -n "$name" ]; then
      device=$(volume_device "$name") || return 1
      case $device in
        *docker.sock*) return 1 ;;
      esac
      ! holds_daemon_socket "$device" || return 1
    fi
  done <<<"$list"
}

# Prints the sockets, and the files with the name of the Docker socket, that the container sees under a path.
search_for_sockets() {
  docker exec "$1" find "$2" '(' -type s -o -name 'docker.sock*' ')' </dev/null 2>/dev/null
}

# Nothing that is mounted in the container holds a socket, or a file with the name of the Docker socket. The search
# runs in the container, as its user, so it sees what the container sees, wherever the mount comes from. A folder
# that this user cannot open is not searched: the container cannot reach what is in it either. Temporary file
# systems are left out, because what they hold was made by the container itself.
mounts_hold_no_socket() {
  local id=$1 list type name source destination found
  list=$(mounts "$id") || return 1
  while IFS= read -r type && IFS= read -r name && IFS= read -r source && IFS= read -r destination; do
    [ "$type" != tmpfs ] || continue
    # First a search that cannot fail unless the container, the "find" command or the mount is missing.
    [ "$(docker exec "$id" find "$destination" -prune </dev/null 2>/dev/null)" = "$destination" ] || return 1
    found=$(search_for_sockets "$id" "$destination" || true)
    [ -z "$found" ] || return 1
  done <<<"$list"
}

# Prints "<host address> <container port>" for every port that the container publishes.
published_ports() {
  # shellcheck disable=SC2016 # The variables belong to the template, not to the shell.
  field "$1" '{{range $port, $bindings := .HostConfig.PortBindings}}{{range $bindings}}{{println .HostIp $port}}{{end}}{{end}}'
}

# The container has a network of its own, and publishes nothing but the ports listed for it.
publishes_listed_ports_only() {
  [ "$(field "$1" '{{.HostConfig.NetworkMode}}')" != host ] &&
    [ "$(field "$1" '{{.HostConfig.PublishAllPorts}}')" = false ]
}

publishes_no_port() { publishes_listed_ports_only "$1" && [ -z "$(published_ports "$1")" ]; }

publishes_on_loopback_only() {
  local ports
  ports=$(published_ports "$1")
  publishes_listed_ports_only "$1" || return 1
  [ -n "$ports" ] || return 0
  ! grep --quiet --invert-match --extended-regexp '^(127\.0\.0\.1|::1) ' <<<"$ports"
}

shows_no_secret() { [ "$(docker inspect "$1" | count_secrets)" -eq 0 ]; }

check_container() {
  local id=$1 service capability='no capability'
  service=$(field "$id" '{{index .Config.Labels "com.docker.compose.service"}}')
  if [ "$service" = proxy ]; then capability='no capability but NET_BIND_SERVICE'; fi

  check "$service: is running" is_running "$id"
  check "$service: root file system is read-only" has_read_only_root "$id"
  check "$service: is not privileged" is_unprivileged "$id"
  check "$service: drops all capabilities" drops_all_capabilities "$id"
  check "$service: is given $capability" adds_no_capability "$id" "$service"
  check "$service: main process holds $capability" holds_no_capability "$id" "$service"
  check "$service: cannot gain new privileges" forbids_new_privileges "$id"
  check "$service: has a memory limit" has_memory_limit "$id"
  check "$service: has a process limit" has_process_limit "$id"
  check "$service: runs as a non-root user" runs_as_non_root "$id"
  check "$service: mounts neither the Docker socket nor a folder that holds it" mounts_no_docker_socket "$id"
  check "$service: nothing that is mounted holds a socket" mounts_hold_no_socket "$id"
  # Only the proxy publishes ports. A stack that runs behind another proxy has no proxy container: its
  # application is then published, on the loopback address only.
  if [ "$service" = proxy ]; then
    check 'proxy: publishes nothing but the ports listed for it' publishes_listed_ports_only "$id"
  elif [ "$service" = app ] && [ -z "$proxy" ]; then
    check 'app: is published on the loopback address only (the stack has no proxy container)' publishes_on_loopback_only "$id"
  else
    check "$service: publishes no port" publishes_no_port "$id"
  fi
  if [ -n "$secrets" ]; then
    check "$service: docker inspect shows no secret value" shows_no_secret "$id"
  fi
}

# --- Checks on the database network --------------------------------------------------------------------------------

db_networks_are_internal() {
  local network networks
  # shellcheck disable=SC2016 # The variables belong to the template, not to the shell.
  networks=$(field "$db" '{{range $name, $network := .NetworkSettings.Networks}}{{println $name}}{{end}}')
  [ -n "$networks" ] || return 1
  for network in $networks; do
    [ "$(docker network inspect --format '{{.Internal}}' "$network")" = true ] || return 1
  done
}

# The probe is first tried against the database itself, to know that a failure means "unreachable" and not
# "the probe does not work".
db_cannot_reach_internet() {
  docker exec "$db" nc -z -w 3 127.0.0.1 5432 >/dev/null 2>&1 || return 1
  ! docker exec "$db" nc -z -w 5 1.1.1.1 443 >/dev/null 2>&1
}

# Tries a TCP connection from the network of the Docker host, which is not always the machine this script runs on.
probe_from_host() {
  docker run --rm --network host --user 65534:65534 --cap-drop ALL --read-only \
    --security-opt no-new-privileges --label "reimbear-hardening=$project" \
    --entrypoint nc "$(field "$db" '{{.Image}}')" -z -w 3 "$1" "$2" >/dev/null 2>&1
}

# The probe is first tried against a published port, for the same reason as above.
db_cannot_be_reached_from_host() {
  local id published='' address addresses
  for id in $containers; do
    published=$(field "$id" '{{range .NetworkSettings.Ports}}{{range .}}{{println .HostIp .HostPort}}{{end}}{{end}}')
    [ -z "$published" ] || break
  done
  [ -n "$published" ] || return 1
  read -r address published <<<"$published"
  case $address in
    0.0.0.0 | ::) address=127.0.0.1 ;;
  esac
  probe_from_host "$address" "$published" || return 1

  addresses=$(field "$db" '{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}')
  [ -n "$addresses" ] || return 1
  for address in $addresses; do
    ! probe_from_host "$address" 5432 || return 1
  done
}

# --- Check on the folder of the secret files -----------------------------------------------------------------------

# Prints the folder of every secret file that a container of the stack is given, as the Docker host names it.
secret_folders() {
  local id list type name source destination
  for id in $containers; do
    list=$(mounts "$id") || return 1
    while IFS= read -r type && IFS= read -r name && IFS= read -r source && IFS= read -r destination; do
      case $destination in
        /run/secrets/*) if [ "$type" = bind ]; then printf '%s\n' "${source%/*}"; fi ;;
      esac
    done <<<"$list"
  done
}

# The secret files can be read by every user, because each container reads them as a user of its own, which is not
# their owner. What protects them is their folder, so it must be closed to the group and to the other users. Its
# mode is read where the folder is, on the Docker host, by a short-lived container that is given the folder
# read-only, as a user that cannot enter it when it is closed.
secrets_folder_is_closed() {
  local folder folders mode
  folders=$(secret_folders) || return 1
  [ -n "$folders" ] && [ -n "$db" ] || return 1
  while IFS= read -r folder; do
    mode=$(docker run --rm --network none --user 65534:65534 --cap-drop ALL --read-only \
      --security-opt no-new-privileges --label "reimbear-hardening=$project" \
      --mount "type=bind,source=$folder,target=/folder,readonly" \
      --entrypoint stat "$(field "$db" '{{.Image}}')" -c '%a' /folder </dev/null 2>/dev/null) || return 1
    case $mode in
      *00) ;;
      *) return 1 ;;
    esac
  done <<<"$(sort -u <<<"$folders")"
}

# --- Check on the image --------------------------------------------------------------------------------------------

# Looks for the secret values in every layer of the application image, in its configuration and in its build
# history. Layers are searched as they are stored, so a file removed by a later layer is found too. A layer is
# stored plain or compressed with gzip. One compressed with zstd cannot be read here, so it fails the check.
image_holds_no_secret() {
  local file found
  scratch=$(mktemp -d)
  docker save "$(field "$app" '{{.Image}}')" | tar -x -f - -C "$scratch" || return 1
  while IFS= read -r file; do
    case $(od -A n -t x1 -N 4 "$file" | tr -d ' \n') in
      1f8b*) found=$(gzip --decompress --stdout "$file" | count_secrets) ;;
      28b52ffd) return 1 ;;
      *) found=$(count_secrets <"$file") ;;
    esac
    [ "$found" -eq 0 ] || return 1
  done < <(find "$scratch" -type f)
}

# --- Run -----------------------------------------------------------------------------------------------------------

echo "Checking the hardening of the Compose project \"$project\""

check 'the stack has an application container' test -n "$app"
check 'the stack has a database container' test -n "$db"
check 'the secrets of the stack can be read, to look for them where they must not be' test -n "$secrets"

for id in $containers; do
  check_container "$id"
done

if [ -n "$db" ]; then
  check 'db: every network of the database is internal' db_networks_are_internal
  check 'db: cannot reach the internet' db_cannot_reach_internet
  check 'db: cannot be reached from the host' db_cannot_be_reached_from_host
fi

check 'the folder of the secret files is closed to the group and to other users' secrets_folder_is_closed

if [ -n "$app" ] && [ -n "$secrets" ]; then
  check 'app: the image holds no secret' image_holds_no_secret
fi

if [ "$failures" -gt 0 ]; then
  echo "Hardening check failed: $failures problem(s)." >&2
  exit 1
fi
echo 'Hardening check passed.'
