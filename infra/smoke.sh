#!/usr/bin/env bash
#
# Tests the Docker installation from nothing: installs it with infra/install.sh, waits for the application behind
# the proxy over HTTPS, checks that it stores files and has them opened, creates a company with the setup token and a
# second factor, stores a receipt, pays somebody back from the photo of a receipt to the payment file, backs up the
# database and the files, destroys every volume, restores into new ones, starts again, signs in, and checks the activity
# log, the company, the receipts and the payment file. Then it restores the database alone, and checks that no file is
# lost. Before the restore, it interrupts others at their worst moments, and checks that the database and the files are
# always both there or both gone. On the way, it checks what the scripts must refuse: secret files that are not plain
# files or that disagree, a backup written through a link, a changed backup, a backup without its MAC, and the files of
# another backup. It also checks that the containers can read secret files that a copy had closed, that a database
# without its owner is never reported as healthy, that the installer finishes an installation whose first start failed,
# that clients on IPv6 are told apart, and that an update brings a new configuration of the proxy.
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
unset BACKUP_RECIPIENT BACKUP_IDENTITY_FILE SITE_ADDRESS PUBLIC_URL HTTP_PORT HTTPS_PORT SOURCE_URL EDGE_IPV6
export COMPOSE_PROJECT_NAME=reimbear-infra-test
export COMPOSE_ENV_FILES=$scratch/compose.env
export SECRETS_DIR=$scratch/secrets
export REIMBEAR_IMAGE=reimbear:smoke
export EDGE_PREFIX=10.213.87
# The test fetches no exchange rates. It also checks that the setting reaches the application.
export RATES=off
# No identity provider is there: only that the setting reaches the application is checked.
export SSO_PRIVATE_ORIGINS=http://sso.internal:8080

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

# The installer writes the address and the ports to the environment file, where every later command finds them.
run_installer() { HTTP_PORT=18080 HTTPS_PORT=18443 infra/install.sh --address localhost --mail-from reimbear@localhost --yes; }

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

# Whose browser sends the next requests: the file of its cookies. The administrator is there first.
as() { cookies=$scratch/cookies-$1; }
as administrator

# Sends a request to the API as the web app does: through the proxy, for the company if there is one yet, with the cookies
# of one browser. A body comes from standard input. Prints the answer, and fails when it is a refusal.
api() {
  local method=$1 path=$2 answer status
  shift 2
  answer=$(curl --silent --show-error --max-time 30 --cacert "$scratch/root.crt" --request "$method" \
    --cookie "$cookies" --cookie-jar "$cookies" --header "Origin: $url" \
    --header "X-Company-Id: ${company:-}" --write-out '\n%{http_code}' "$@" "$url$path") || return 1
  status=${answer##*$'\n'}
  answer=${answer%$'\n'*}
  case $status in
    2??) printf '%s\n' "$answer" ;;
    *)
      echo "$method $path answered $status: $answer" >&2
      return 1
      ;;
  esac
}

# Sends a JSON body, which is in no argument of a process.
send() { api "$1" "$2" --header 'Content-Type: application/json' --data-binary @-; }

# Prints a text property of the JSON object on standard input. The values that are read here hold no quote.
property() { sed -n -E "s/.*\"$1\":\"([^\"]*)\".*/\1/p"; }

# Prints the code that an authenticator app would show now for the secret on standard input.
code_of_app() {
  docker compose exec --no-TTY app node --input-type=module --eval "
    import { text } from 'node:stream/consumers'
    import { base32Decode, hotp } from '/app/dist/auth/totp.js'
    console.log(hotp(base32Decode((await text(process.stdin)).trim()), Math.floor(Date.now() / 30_000)))"
}

# Signs in with the password and a code, in a browser that knows nothing yet.
sign_in() {
  local answer
  rm -f "$cookies"
  answer=$(send POST /api/session/password <<<"{ \"email\": \"$1\", \"password\": \"$password\" }") ||
    fail "the password of $1 does not open the installation"
  [ "$answer" = '{"next":"second-factor"}' ] || fail "the installation does not ask $1 for the second factor: $answer"
  send POST /api/session/second-factor <<<"{ \"code\": \"$(code_of_app <<<"$2")\" }" >/dev/null ||
    fail "the second factor of $1 does not open the installation"
}

# Sets up the second factor of whoever is signed in, and prints its secret.
enrol() {
  local secret answer
  secret=$(api POST /api/second-factor/setup | property secret) || fail 'the second factor cannot be set up'
  answer=$(send POST /api/second-factor/confirm <<<"{ \"code\": \"$(code_of_app <<<"$secret")\" }") ||
    fail 'the first code is refused'
  grep --quiet --fixed-strings '"recoveryCodes":["' <<<"$answer" || fail 'there are no recovery codes'
  printf '%s\n' "$secret"
}

# Prints the token of the invitation of an address. It is in the email only, and the test has no mail server: the email
# is read where it waits, with the key of the installation.
invitation_token() {
  in_app "
    const { rows } = await deps.authDb.execute(\"select id, payload_encrypted from auth.outbox where kind = 'email'\")
    for (const { id, payload_encrypted: payload } of rows) {
      const text = decryptSecret(deriveKey(deps.config.secretKey, 'outbox'), payload, 'outbox:' + id)
      const { to, data } = JSON.parse(text)
      const token = to === '$1' && /[#&]token=([^&]+)/.exec(data.link ?? '')
      if (token) console.log(token[1])
    }
  "
}

# Brings somebody into the company with one role. The name of the role is the name of their browser and of their address.
# Prints the secret of their second factor.
join_as() {
  local address=$1@reimbear.example token
  as administrator
  send POST /api/invitations <<<"{ \"email\": \"$address\", \"roles\": [\"$1\"] }" >/dev/null ||
    fail "the $1 cannot be invited"
  token=$(invitation_token "$address")
  [ -n "$token" ] || fail "there is no email with the invitation of the $1"
  as "$1"
  send POST /api/invitations/accept >/dev/null <<JSON || fail "the $1 cannot accept the invitation"
{ "companyId": "$company", "token": "$token", "email": "$address", "name": "The $1", "password": "$password",
  "locale": "en" }
JSON
  enrol
}

new_id() { sql 'select gen_random_uuid()'; }

# Prints the version that the report has now. Whoever decides says which one they saw.
report_version() { sql "select version from app.report where id = '$report'"; }

# Prints the name of the company, as the database has it.
name_in_database() { sql "select name from auth.company where id = '$company'"; }

# Prints the number of tables in the database, those of PostgreSQL itself left out.
count_tables() {
  sql "select count(*) from pg_catalog.pg_tables where schemaname not in ('pg_catalog', 'information_schema')"
}

# Runs init-secrets.sh on a folder of the scratch folder that holds the given entries, one on each line. It must
# refuse the folder for the given reason and add nothing to it.
check_secrets_refusal() {
  local folder=$scratch/$1 entries=$2 reason=$3 output
  if output=$(COMPOSE_ENV_FILES=$folder.env SECRETS_DIR=$folder infra/init-secrets.sh 2>&1); then
    fail "init-secrets.sh accepted the folder $1"
  fi
  [ "$output" = "$reason" ] || fail "init-secrets.sh refused the folder $1 with another message: $output"
  [ "$(ls -A "$folder")" = "$entries" ] || fail "init-secrets.sh changed the folder $1 that it refused"
  echo "init-secrets.sh refuses the folder $1"
}

# Prints the type and the mode of a file, as ls shows them.
mode_of() {
  # shellcheck disable=SC2012 # Only the mode is read, never the name.
  ls -ld "$1" | cut -c1-10
}

# Runs a program of the application, with its settings, in a container of its own: the application need not run.
in_new_app() { docker compose --progress quiet run --rm --no-deps --no-TTY app "$@" </dev/null; }

# Runs JavaScript in the application, with what its server is made of. It can use "deps", and "company".
in_app() {
  docker compose exec --no-TTY app node --input-type=module --eval "
    import { createHash } from 'node:crypto'
    import { Readable } from 'node:stream'
    import { utimes } from 'node:fs/promises'
    import { loadConfig } from '/app/dist/config.js'
    import { companyKey, decryptSecret, deriveKey } from '/app/dist/crypto/secrets.js'
    import { withCompany } from '/app/dist/db/with-company.js'
    import { closeDeps, createDeps } from '/app/dist/deps.js'
    import { decryptStream, encryptStream } from '/app/dist/files/cipher.js'
    import { newObjectKey } from '/app/dist/files/store.js'
    import { cleanupTasks } from '/app/dist/receipts/cleanup.js'
    const deps = createDeps(loadConfig(process.env), console)
    const company = '$company'
    const readKey = () => withCompany(deps.db, company, (tx) => companyKey(tx, deps.config.secretKey, company))
    $1
    await closeDeps(deps)
  " </dev/null
}

# Stores a file as the application does, without a row, and prints its key and its SHA-256.
store_file() {
  in_app "
    const objectKey = newObjectKey(company)
    const content = Buffer.from('%PDF-1.7 ' + objectKey)
    await deps.files.put(objectKey, Readable.from([content]).pipe(encryptStream(await readKey(), objectKey)))
    console.log(objectKey, createHash('sha256').update(content).digest('hex'))
  "
}

# Prints the SHA-256 of what a stored file holds.
digest_of_file() {
  in_app "
    const file = await deps.files.get('$1')
    const hash = createHash('sha256')
    for await (const chunk of file.pipe(decryptStream(await readKey(), '$1'))) hash.update(chunk)
    console.log(hash.digest('hex'))
  "
}

# Prints the files of the volume, whatever they are.
files_in_volume() { in_new_app find /data/files -type f; }

# Copies a file with its last byte replaced by another one.
change_last_byte() {
  local size last
  size=$(wc -c <"$1")
  last=$(tail -c 1 "$1" | od -A n -t u1 | tr -d ' \n')
  {
    head -c "$((size - 1))" "$1"
    # shellcheck disable=SC2059 # The format is the byte itself, in octal.
    printf "\\$(printf '%03o' "$((last ^ 1))")"
  } >"$2"
  [ "$(wc -c <"$2")" -eq "$size" ] || fail "$2 does not have the size of $1"
}

# Copies the four files of a backup under another name.
copy_backup() {
  local ending
  for ending in '' .mac .files .files.mac; do cp "$1$ending" "$2$ending"; done
}

# Tries to restore a backup. It must be refused for the given reason, and leave the database and the files empty.
check_restore_refusal() {
  local file=$1 reason=$2 output
  if output=$(BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$file" 2>&1); then
    fail "restore.sh accepted $file"
  fi
  grep --quiet --fixed-strings "$reason" <<<"$output" || fail "restore.sh refused $file with another message: $output"
  [ "$(count_tables)" = 0 ] || fail "the database is not empty after restore.sh refused $file"
  [ -z "$(files_in_volume)" ] || fail "the volume of the files is not empty after restore.sh refused $file"
}

# Starts to restore a backup, in a process group of its own, as a terminal does. Returns while PostgreSQL builds the slow
# index: pg_restore has read the whole backup by then.
start_slow_restore() {
  local attempts=90
  set -m
  BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$1" </dev/null >"$scratch/said" 2>&1 &
  slow_restore=$!
  set +m
  until [ "$(sql "select count(*) from pg_stat_activity where state = 'active' and query like 'CREATE INDEX smoke_slow%'")" = 1 ]; do
    attempts=$((attempts - 1))
    if [ "$attempts" -le 0 ] || ! kill -0 "$slow_restore" 2>/dev/null; then
      fail "the restore did not come to the slow index: $(cat "$scratch/said")"
    fi
    sleep 1
  done
}

# Prints the connections of a restore that are still open.
count_restores() { sql "select count(*) from pg_stat_activity where application_name = 'reimbear_restore'"; }

step 'Start from nothing'
remove_stack
rm -rf "$scratch"
mkdir -p "$scratch"
: >"$COMPOSE_ENV_FILES"

step 'Check that init-secrets.sh touches nothing but plain files'
not_plain='setup_token is not a plain file of yours: refusing to touch it.'
reading_not_plain='reading_api_key is not a plain file of yours: refusing to touch it.'
mkdir "$scratch/with-linked-reading-key"
mkdir "$scratch/with-symbolic-link" "$scratch/with-hard-link" "$scratch/with-folder" "$scratch/with-old-owner"
echo 'not a secret of the stack' >"$scratch/target"
chmod 600 "$scratch/target"
ln -s ../target "$scratch/with-symbolic-link/setup_token"
check_secrets_refusal with-symbolic-link setup_token "$not_plain"
[ "$(mode_of "$scratch/target")" = '-rw-------' ] || fail 'init-secrets.sh changed the target of a symbolic link'
ln "$scratch/target" "$scratch/with-hard-link/setup_token"
check_secrets_refusal with-hard-link setup_token "$not_plain"
ln -s ../target "$scratch/with-linked-reading-key/reading_api_key"
check_secrets_refusal with-linked-reading-key reading_api_key "$reading_not_plain"
[ "$(mode_of "$scratch/target")" = '-rw-------' ] || fail 'init-secrets.sh changed the target of a hard link'
mkdir "$scratch/with-folder/setup_token"
check_secrets_refusal with-folder setup_token "$not_plain"
echo 'postgres://postgres:superuser-password@db:5432/reimbear' >"$scratch/with-old-owner/owner_database_url"
check_secrets_refusal with-old-owner owner_database_url 'owner_database_url still names the superuser. This installation predates the owner role: remove its volumes and its secret files, then install again.'

step 'Check that the two secrets of the owner always agree'
mkdir "$scratch/with-two-passwords" "$scratch/without-password"
echo 'postgres://reimbear_owner:first-password@db:5432/reimbear' >"$scratch/with-two-passwords/owner_database_url"
echo 'second-password' >"$scratch/with-two-passwords/owner_password"
check_secrets_refusal with-two-passwords $'owner_database_url\nowner_password' 'owner_password and owner_database_url hold different passwords. If the migrations of this installation work, the one in owner_database_url is right: remove owner_password and run this script again. Otherwise, bring both files back from your copy of the secrets folder.'
echo 'postgres://reimbear_owner:first%2Dpassword@db:5432/reimbear' >"$scratch/without-password/owner_database_url"
# The second run finds both files and must accept them.
for run in first second; do
  COMPOSE_ENV_FILES=$scratch/without-password.env SECRETS_DIR=$scratch/without-password infra/init-secrets.sh \
    >/dev/null || fail "the $run run of init-secrets.sh failed on a folder without owner_password"
done
[ "$(cat "$scratch/without-password/owner_password")" = 'first-password' ] ||
  fail 'init-secrets.sh made a password that is not the one of owner_database_url'
echo 'A missing owner_password is taken from owner_database_url'

step 'Check that the containers can read the secret files again after a copy that closed them'
closed=$scratch/closed-by-a-copy
mkdir "$closed"
restore_secrets() { COMPOSE_ENV_FILES=$closed.env SECRETS_DIR=$closed infra/init-secrets.sh >/dev/null; }
restore_secrets || fail 'init-secrets.sh failed on an empty folder'
for name in reading_api_key maps_api_key; do
  [ ! -e "$closed/$name" ] || fail "init-secrets.sh made $name, which only the provider can"
  echo 'the key of the operator' >"$closed/$name"
done
chmod 600 "$closed"/*
restore_secrets || fail 'init-secrets.sh failed on a folder that a copy had closed'
for file in "$closed"/*; do
  case $(mode_of "$file") in
    -r??r??r??) ;;
    *) fail "the containers cannot read ${file##*/} after init-secrets.sh: $(mode_of "$file")" ;;
  esac
done
for name in reading_api_key maps_api_key; do
  [ "$(cat "$closed/$name")" = 'the key of the operator' ] || fail "init-secrets.sh changed $name"
done
echo 'Every secret file can be read again, also the two that are never created'

step 'Install with a first start that fails, and check that a database without its owner is not healthy'
# The first start fails, the container starts again by itself, and PostgreSQL then runs without the owner.
printf '%s\n' '#!/usr/bin/env bash' 'echo "This first start fails on purpose." >&2' 'exit 1' >"$scratch/no-owner.sh"
chmod 755 "$scratch/no-owner.sh"
# The check itself is the one of the stack. It is only made more often, so that the answer comes sooner.
cat >"$scratch/no-owner.yaml" <<YAML
services:
  db:
    volumes:
      - ./$scratch/no-owner.sh:/docker-entrypoint-initdb.d/10-owner.sh:ro
    healthcheck:
      interval: 2s
      start_period: 5s
YAML
start_without_owner() {
  docker compose --file compose.yaml --file "$scratch/no-owner.yaml" up --detach --wait --wait-timeout 90 db
}
if output=$(COMPOSE_FILE=compose.yaml:$scratch/no-owner.yaml run_installer 2>&1); then
  fail 'the installer says that all is well although the database has no owner'
fi
printf '%s\n' "$output"
grep --quiet --fixed-strings 'docker compose logs' <<<"$output" || fail 'the installer does not say where to read why'
attempts=45
until docker compose exec --no-TTY db pg_isready --quiet --host=127.0.0.1 2>/dev/null; do
  attempts=$((attempts - 1))
  [ "$attempts" -gt 0 ] || fail 'the database did not start again after its first start failed'
  sleep 2
done
[ "$(sql "select count(*) from pg_catalog.pg_roles where rolname = 'reimbear_owner'")" = 0 ] ||
  fail 'the owner exists although the first start failed'
if start_without_owner; then fail 'a database without its owner is reported as healthy'; fi
grep --quiet --fixed-strings 'This first start fails on purpose.' <<<"$(docker compose logs --no-color db)" ||
  fail 'the log of the database does not say why its first start failed'
echo 'A database whose first start failed is not healthy, and its log says why'

step 'Install again: the installer finishes what failed'
kept=$(cat "$SECRETS_DIR"/*)
output=$(run_installer 2>&1) || fail "the second run of the installer failed: $output"
printf '%s\n' "$output"
[ "$(cat "$SECRETS_DIR"/*)" = "$kept" ] || fail 'the second run of the installer changed a secret'
for text in "$url" "$(cat "$SECRETS_DIR/setup_token")"; do
  grep --quiet --fixed-strings "$text" <<<"$output" || fail 'the installer does not give the address and the setup token'
done

step 'Install once more: nothing is left to do'
started=$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps --quiet app)")
output=$(run_installer 2>&1) || fail "the installer failed on an installation that works: $output"
grep --quiet --fixed-strings 'Reimbear already works here' <<<"$output" || fail "the installer did not see that Reimbear works: $output"
[ "$(docker inspect --format '{{.State.StartedAt}}' "$(docker compose ps --quiet app)")" = "$started" ] ||
  fail 'the installer started an installation that works again'
echo 'The installer leaves an installation that works alone'

step 'Wait for the application behind the proxy, over HTTPS'
wait_for_health || fail "no healthy answer from $url/api/health"
echo "$url/api/health answers through the proxy, with a certificate that verifies"

step 'Check that the application tells two clients on IPv6 apart'
# Makes a network on the Docker host, and prints the IPv6 address that the host has in it. The application counts the
# attempts of a client for its first 64 bits, and each network has others. With "masquerade", Docker would replace the
# address by another one of the host on the way to the proxy.
address_in_new_network() {
  docker network create --ipv6 --opt com.docker.network.bridge.enable_ip_masquerade=false \
    --label "com.docker.compose.project=$COMPOSE_PROJECT_NAME" "$COMPOSE_PROJECT_NAME-client-$1" >/dev/null &&
    docker network inspect --format '{{range .IPAM.Config}}{{println .Gateway}}{{end}}' \
      "$COMPOSE_PROJECT_NAME-client-$1" | grep --fixed-strings :
}

# Signs in from an address of the Docker host as people who do not exist, until the application has enough of this client
# or the given number of attempts is reached. Prints the last answer. The certificate is checked elsewhere.
sign_in_from() {
  docker run --rm --network host --label "com.docker.compose.project=$COMPOSE_PROJECT_NAME" --entrypoint node \
    "$REIMBEAR_IMAGE" --input-type=module --eval "
      import { request } from 'node:https'
      const [address, attempts] = process.argv.slice(1)
      const headers = { host: 'localhost:18443', origin: '$url', 'content-type': 'application/json' }
      const connection = { host: address, localAddress: address, port: 18443, servername: 'localhost' }
      const options = { ...connection, method: 'POST', path: '/api/session/password', headers, rejectUnauthorized: false }
      const signIn = (email) => new Promise((resolve, reject) => {
        const sent = request(options, (answer) => resolve(answer.resume().statusCode))
        sent.on('error', reject).end(JSON.stringify({ email, password: 'not the password' }))
      })
      let status
      for (let i = 0; i < Number(attempts) && status !== 429; i++) {
        status = await signIn(address.replaceAll(':', '-') + i + '@reimbear.example')
      }
      console.log(status)" "$1" "$2"
}
if grep --quiet --line-regexp 'EDGE_IPV6=false' "$COMPOSE_ENV_FILES"; then
  echo 'Not checked: the installer found that Docker cannot use IPv6 on this machine'
else
  first=$(address_in_new_network first) || fail 'no network with IPv6 can be made for the first client'
  second=$(address_in_new_network second) || fail 'no network with IPv6 can be made for the second client'
  [ "$(sign_in_from "$first" 100)" = 429 ] || fail 'a client on IPv6 can try passwords without end, so this step proves nothing'
  answer=$(sign_in_from "$second" 1)
  [ "$answer" = 401 ] || fail "a client on IPv6 is answered $answer for the attempts of another one"
  echo 'One client on IPv6 used up its attempts, and another one can still sign in'
fi

step 'Check that the application serves the web app, with the headers that protect it'
page=$(curl --silent --fail --max-time 5 --include --cacert "$scratch/root.crt" "$url/sign-in") ||
  fail "no page from $url/sign-in"
for text in 'content-security-policy: ' 'strict-transport-security: ' '<div id="root">'; do
  grep --quiet --ignore-case --fixed-strings "$text" <<<"$page" || fail "the page of the web app comes without $text"
done
echo 'The page of the web app comes through the proxy, with its headers'
script=$(sed -n -E 's/.*<script [^>]*src="([^"]+)".*/\1/p' <<<"$page" | head -n 1)
[ -n "$script" ] || fail "the page of the web app names no script: $page"
curl --silent --fail --max-time 5 --cacert "$scratch/root.crt" --header 'Accept-Encoding: gzip' \
  --dump-header "$scratch/headers" --output "$scratch/script.gz" "$url$script" || fail "no script from $url$script"
grep --quiet --ignore-case '^content-encoding: gzip' "$scratch/headers" ||
  fail "the script $script does not come compressed: $(cat "$scratch/headers")"
gzip -t <"$scratch/script.gz" || fail "the script $script says that it is compressed, and is not"
echo 'A script of the web app comes compressed'

step 'Check that the application stores files, and that the preview service opens them'
picture=iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAE0lEQVQImWP4z8DwnwGM/zMwAAAf7gP9qS/A4gAAAABJRU5ErkJggg==
docker compose exec --no-TTY app node --input-type=module --eval "
  import { createDiskStore } from '/app/dist/files/disk.js'
  import { createRenderer } from '/app/dist/preview/render.js'
  await createDiskStore(process.env.FILES_DIR).check()
  const renderer = createRenderer({ socket: process.env.PREVIEW_SOCKET })
  const job = { kind: 'receipt', mediaType: 'image/png' }
  const rendered = await renderer.render(job, Buffer.from('$picture', 'base64'))
  if (!rendered.ok) throw new Error('The preview service answered: ' + rendered.reason)
" || fail 'the application cannot store a file or have it opened'
echo 'A file can be written to the volume, and a picture sent to the preview service comes back as a page'

step 'Check what the preview service can reach, with programs that Node.js does not hold back'
docker compose exec --no-TTY preview sh -c '
  [ ! -e /run/secrets ] || { echo "It finds /run/secrets"; exit 1; }
  ! ls /data/files 2>/dev/null || { echo "It can open the folder of the files"; exit 1; }
  [ -z "$(find /data -type f 2>/dev/null)" ] || { echo "It finds files under /data"; exit 1; }
  ! nc -z -w 3 1.1.1.1 443 2>/dev/null || { echo "It reaches the internet"; exit 1; }
  ! nc -z -w 3 db 5432 2>/dev/null || { echo "It reaches the database"; exit 1; }
' || fail 'the preview service can reach what it must not'
echo 'It finds no secret, no file and no network'

step 'Check that the image holds the licences, and that the web app serves those of others'
docker compose exec --no-TTY app sh -c 'grep -q "GNU AFFERO GENERAL PUBLIC LICENSE" LICENSE && cat THIRD-PARTY-NOTICES.txt' \
  >"$scratch/notices-in-image" || fail 'the image does not hold LICENSE and THIRD-PARTY-NOTICES.txt'
curl --silent --fail --max-time 5 --cacert "$scratch/root.crt" --output "$scratch/notices-served" \
  "$url/THIRD-PARTY-NOTICES.txt" || fail 'the web app does not serve THIRD-PARTY-NOTICES.txt'
cmp -s "$scratch/notices-in-image" "$scratch/notices-served" || fail 'the web app serves other notices than those of the image'
grep -q '^@img/sharp-libvips-linuxmusl-' "$scratch/notices-served" || fail 'the notices are not those of this image'
echo 'LICENSE and THIRD-PARTY-NOTICES.txt are in the image, and the web app serves the second one'

step 'Check that the link to the source code leads to the code that the image was built from'
# In a second worktree, .git is a file, and the build does not know the commit.
if [ -d .git ]; then
  built_from=$(git -c safe.directory="$root" rev-parse HEAD)
else
  built_from=v$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
fi
curl --silent --fail --max-time 5 --cacert "$scratch/root.crt" "$url/api/about" |
  grep -qF "/tree/$built_from\"" || fail "the link to the source code does not lead to $built_from"
echo "The link leads to $built_from"

step 'Check that the settings reach the application'
[ "$(docker compose exec --no-TTY app printenv RATES)" = off ] || fail 'RATES does not reach the application'
[ "$(docker compose exec --no-TTY app printenv SSO_PRIVATE_ORIGINS)" = "$SSO_PRIVATE_ORIGINS" ] ||
  fail 'SSO_PRIVATE_ORIGINS does not reach the application'
echo 'RATES and SSO_PRIVATE_ORIGINS reach the application'

step 'Change the configuration of the proxy, as an update does, and go back'
# The proxy is made from a copy of its files, so that a test that is cut off leaves the code as it is.
updated=$root/$scratch/updated
mkdir -p "$updated/infra"
cp compose.yaml "$updated/"
cp infra/Caddyfile "$updated/infra/"
# The command that people run, for the proxy alone: its options are read from the guide. Without --force-recreate, some
# versions of Docker Compose build the new image and keep the old container, once a command has run that changed nothing.
# That is why the first of these updates changes nothing.
update_options=$(sed -n '/^(umask 022 && git pull)$/{n;s/^docker compose up //p;}' docs/self-hosting.md)
[ -n "$update_options" ] || fail 'docs/self-hosting.md no longer says how to update'
update_proxy() {
  # shellcheck disable=SC2086 # These are several options.
  SECRETS_DIR=$root/$SECRETS_DIR docker compose --project-directory "$updated" --file "$updated/compose.yaml" \
    up $update_options --wait-timeout 60 --no-deps proxy && wait_for_health
}
has_new_header() {
  local answer
  answer=$(curl --silent --fail --max-time 5 --include --cacert "$scratch/root.crt" "$url/api/health") ||
    fail 'the proxy no longer answers'
  grep --quiet --ignore-case '^x-smoke-test: updated' <<<"$answer"
}
update_proxy || fail 'the proxy does not start from a copy of its files'
if has_new_header; then fail 'the new header is there before the update, so this step proves nothing'; fi
# As Git does, a new file takes the place of the old one.
awk '{ print } /Strict-Transport-Security/ { print "\theader X-Smoke-Test updated" }' infra/Caddyfile >"$updated/Caddyfile"
mv "$updated/Caddyfile" "$updated/infra/Caddyfile"
update_proxy || fail 'the proxy does not start with a new configuration'
has_new_header || fail 'the proxy still has its old configuration after an update'
cp infra/Caddyfile "$updated/Caddyfile"
mv "$updated/Caddyfile" "$updated/infra/Caddyfile"
update_proxy || fail 'the proxy does not start with the configuration of before'
if has_new_header; then fail 'the proxy keeps the new configuration after the way back'; fi
start_stack proxy
wait_for_health || fail "no healthy answer from $url/api/health"
echo 'An update brings the new configuration of the proxy, and the way back brings the old one'

step 'Create the first company, with the setup token'
random_hex() { od -A n -t x1 -N 16 /dev/urandom | tr -d ' \n'; }
company=''
company_name="Smoke Test $(random_hex)"
email=smoke@reimbear.example
password=$(random_hex)
answer=$(send POST /api/setup <<JSON
{ "token": "$(cat "$SECRETS_DIR/setup_token")", "companyName": "$company_name", "country": "CH", "locale": "en",
  "name": "Smoke", "email": "$email", "password": "$password" }
JSON
) || fail 'the first company cannot be created'
company=$(property companyId <<<"$answer")
[ "$(name_in_database)" = "$company_name" ] || fail 'the company is not in the database'
person=$(sql "select user_id from auth.membership where company_id = '$company'")
echo 'The setup token creates a company and its administrator'

step 'Set up the second factor'
totp_secret=$(enrol)
answer=$(api GET /api/audit-events) || fail 'the administrator cannot read the activity log'
grep --quiet --fixed-strings '"company.created"' <<<"$answer" || fail "the creation of the company is not in the log: $answer"
echo 'A code of the app completes the sign-in, and the activity log has the creation of the company'

step 'Store a receipt'
stored=$(store_file) || fail 'the application cannot store a receipt'
receipt=${stored% *}
receipt_digest=${stored#* }
sql "
  insert into app.receipt (company_id, owner_id, original_name, media_type, byte_size, sha256, object_key)
    values ('$company', '$person', 'lunch.pdf', 'application/pdf', 100, '\\x$receipt_digest', '$receipt')"
[ "$(digest_of_file "$receipt")" = "$receipt_digest" ] || fail 'the receipt does not open'
if docker compose exec --no-TTY app grep -r -q '%PDF' /data/files; then fail 'the volume holds a receipt in clear'; fi
echo 'The receipt opens, and the volume holds nothing of it in clear'

step 'Pay somebody back: a colleague of each role joins'
employee_secret=$(join_as employee)
manager_secret=$(join_as manager)
accountant_secret=$(join_as accountant)
[ -n "$employee_secret" ] && [ -n "$manager_secret" ] && [ -n "$accountant_secret" ] || fail 'somebody has no second factor'
echo 'An employee, a manager and an accountant accepted their invitations'

step 'Pay somebody back: the accounts'
address='{ "street": "Bahnhofstrasse", "buildingNumber": "1", "postCode": "8001", "town": "Zürich", "country": "CH" }'
as accountant
# An answer long enough to be compressed, if that were not turned off for the API.
answer=$(api GET /api/categories --header 'Accept-Encoding: gzip' --dump-header "$scratch/headers") ||
  fail 'the accountant cannot read the categories'
if grep --quiet --ignore-case '^content-encoding:' "$scratch/headers"; then fail 'an answer of the API comes compressed'; fi
[ "${#answer}" -gt 1000 ] || fail "the categories are too short for this check to prove anything: $answer"
category=$(sql "select id from app.category where company_id = '$company' and kind = 'meal'")
[ -n "$category" ] || fail 'a new company has no category for meals'
send PATCH "/api/categories/$category" >/dev/null <<JSON || fail 'the category does not take its accounts'
{ "account": "5820", "accountName": "Travel", "vatAccount": "1171", "vatAccountName": "Input VAT" }
JSON
send PATCH /api/accounting-settings >/dev/null <<JSON || fail 'the settings of the accounts cannot be saved'
{ "employeesAccount": "2002", "employeesAccountName": "Employees", "journal": "EXP", "journalName": "Expenses" }
JSON
send PUT /api/company-account >/dev/null <<JSON || fail 'the account of the company cannot be entered'
{ "iban": "CH9300762011623852957", "name": "Smoke Test", "address": $address, "password": "$password" }
JSON
as employee
send PUT /api/bank-account >/dev/null <<JSON || fail 'the account of the employee cannot be entered'
{ "iban": "CH7280005000088877766", "name": "The employee", "address": $address, "password": "$password" }
JSON
# Nobody confirms an account that they entered. Without another accountant, an administrator confirms that of the company.
confirm_account() {
  local account
  account=$(sql "select id from app.bank_account where company_id = '$company' and owner_id is $1")
  send POST "/api/bank-accounts/$account/confirm" <<<"{ \"password\": \"$password\" }" >/dev/null
}
as administrator
confirm_account null || fail 'the administrator cannot confirm the account of the company'
as accountant
confirm_account 'not null' || fail 'the accountant cannot confirm the account of the employee'
echo 'Both accounts are confirmed, each by somebody else'

step 'Pay somebody back: from the photo to the approval'
as employee
base64 --decode <<<"$picture" >"$scratch/photo.png"
photo=$(new_id)
api POST "/api/receipts?id=$photo&name=lunch.png" --header 'Content-Type: application/octet-stream' \
  --data-binary "@$scratch/photo.png" >/dev/null || fail 'the photo of the receipt is refused'
attempts=30
until grep --quiet --fixed-strings '"state":"ready"' <<<"$(api GET "/api/receipts/$photo")"; do
  attempts=$((attempts - 1))
  [ "$attempts" -gt 0 ] || fail "the photo was never drawn: $(api GET "/api/receipts/$photo")"
  sleep 1
done
expense=$(new_id)
day=$(sql "select (now() at time zone 'Europe/Zurich')::date")
# CHF 46.50, of which CHF 3.48 is VAT at 8.1%: 46.50 x 8.1 / 108.1 = 3.48.
send POST /api/expenses >/dev/null <<JSON || fail 'the expense cannot be saved'
{ "id": "$expense", "spentOn": "$day", "merchant": "Restaurant Kornblume", "categoryId": "$category", "country": "CH",
  "currency": "CHF", "amount": 4650, "receiptId": "$photo", "lines": [{ "vatRate": 810, "gross": 4650, "vat": 348 }] }
JSON
version=$(sql "select version from app.expense where id = '$expense'")
answer=$(send POST /api/expenses/submit <<<"{ \"expenses\": [{ \"id\": \"$expense\", \"version\": $version }], \"explanations\": [] }") ||
  fail 'the expense cannot be sent'
report=$(property reportId <<<"$answer")
[ -n "$report" ] || fail "the expense was not sent: $answer"
if send POST "/api/approvals/$report/approve" <<<"{ \"version\": $(report_version) }" >/dev/null 2>&1; then
  fail 'the employee approves their own expense'
fi
as manager
send POST "/api/approvals/$report/approve" <<<"{ \"version\": $(report_version) }" >/dev/null ||
  fail 'the manager cannot approve the expense'
echo 'The employee sent an expense with its receipt, and the manager approved it'

step 'Pay somebody back: from the review to the payment file'
as accountant
answer=$(send POST /api/review/complete <<<"{ \"reports\": [{ \"id\": \"$report\", \"version\": $(report_version) }] }") ||
  fail 'the review cannot be completed'
grep --quiet --fixed-strings '"code":null' <<<"$answer" || fail "the review is not complete: $answer"
export_id=$(new_id)
send POST /api/exports <<<"{ \"id\": \"$export_id\", \"reportIds\": [\"$report\"] }" >/dev/null ||
  fail 'the expense cannot be exported'
api GET "/api/exports/$export_id/file?format=csv" >"$scratch/export.csv" || fail 'the file of the export does not open'
for text in 5820 1171 2002 46.50 3.48 43.02; do
  grep --quiet --fixed-strings "$text" "$scratch/export.csv" || fail "the export does not hold $text: $(cat "$scratch/export.csv")"
done
payment=$(new_id)
send POST /api/payments >/dev/null <<JSON || fail 'the payment cannot be prepared'
{ "id": "$payment", "executeOn": "$day", "reportIds": ["$report"], "byHand": [] }
JSON
api GET "/api/payments/$payment/file" >"$scratch/payment.xml" || fail 'the payment file does not open'
for text in '<CtrlSum>46.50</CtrlSum>' '<IBAN>CH7280005000088877766</IBAN>' '<InstdAmt Ccy="CHF">46.50</InstdAmt>'; do
  grep --quiet --fixed-strings "$text" "$scratch/payment.xml" || fail "the payment file does not hold $text"
done
echo 'The export holds the accounts, and the payment file the amount and the IBAN of the employee'

step 'Start again after a build that changes nothing'
# The new build can take the name of the image that the containers run, whose old identifier is then gone.
start_stack --build

step 'Back up'
docker run --rm --entrypoint age-keygen "$REIMBEAR_IMAGE" >"$scratch/identity.txt" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$scratch/identity.txt")
[ -n "$recipient" ] || fail 'no backup key pair could be made'
# Someone who can write to the folder of the backups must not be able to have another file overwritten.
for name in link.age other.age.mac third.age.files fourth.age.files.mac; do ln -s target "$scratch/$name"; done
ln -s nowhere "$scratch/dangling.age"
BACKUP_RECIPIENT=$recipient infra/backup.sh "$scratch/backup.age"
for name in link.age other.age third.age fourth.age dangling.age; do
  if output=$(BACKUP_RECIPIENT=$recipient infra/backup.sh "$scratch/$name" 2>&1); then
    fail "backup.sh wrote to $name although a link is in its place"
  fi
  grep --quiet --fixed-strings 'already exists. A backup is never written over another file.' <<<"$output" ||
    fail "backup.sh refused $name with another message: $output"
done
[ "$(cat "$scratch/target")" = 'not a secret of the stack' ] || fail 'backup.sh wrote through a link'
[ ! -e "$scratch/nowhere" ] || fail 'backup.sh created the target of a link'
for name in backup.age backup.age.mac backup.age.files backup.age.files.mac; do
  [ -f "$scratch/$name" ] && [ ! -L "$scratch/$name" ] || fail "$name is not a plain file"
  [ "$(mode_of "$scratch/$name")" = '-rw-------' ] || fail "$name can be read by other users"
done
[ -z "$(find "$scratch" -name '.reimbear-backup.*')" ] || fail 'backup.sh left its private folder behind'
echo 'backup.sh writes through no link'

step 'Check that the backup is encrypted'
for name in backup.age backup.age.files; do
  [ "$(head -c 21 "$scratch/$name")" = 'age-encryption.org/v1' ] || fail "$name is not an age file"
done
# First a plain dump, to know that the name would be found in a file that is not encrypted.
docker compose exec --no-TTY db pg_dump --username postgres --dbname reimbear --format plain >"$scratch/plain.sql"
LC_ALL=C grep --text --quiet --fixed-strings "$company_name" "$scratch/plain.sql" ||
  fail 'a plain dump does not hold the name of the company'
if LC_ALL=C grep --text --quiet --fixed-strings "$company_name" "$scratch/backup.age"; then
  fail 'the backup holds the name of the company in clear'
fi
echo 'The backup is made of age files and does not hold the name of the company, which a plain dump does'
docker run --rm --interactive --entrypoint age --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$root/$scratch/identity.txt,target=/identity,readonly" \
  "$REIMBEAR_IMAGE" --decrypt --identity /identity <"$scratch/backup.age.files" >"$scratch/files.tar"
tar -tf "$scratch/files.tar" | grep --quiet --fixed-strings "${receipt#*/}" || fail 'the archive does not hold the receipt'
if LC_ALL=C grep --text --quiet --fixed-strings '%PDF' "$scratch/files.tar"; then fail 'the archive holds a receipt in clear'; fi
echo 'Whoever opens the archive of the files finds the receipt, still encrypted'

step 'Check the hardening of the stack and of its backup, with the commands of a small server'
# These commands know short options only, as those of BusyBox do.
mkdir "$scratch/short"
for name in awk find grep gzip head mktemp od sed sort tar tr wc; do
  cat >"$scratch/short/$name" <<SCRIPT
#!/bin/sh
for option; do
  case \$option in
    --) break ;;
    --*) echo "$name: unrecognized option: \$option" >&2; exit 2 ;;
  esac
done
exec "$(command -v "$name")" "\$@"
SCRIPT
  chmod 755 "$scratch/short/$name"
done
PATH=$root/$scratch/short:$PATH infra/hardening.sh "$scratch/backup.age" | tee "$scratch/said"
grep --quiet --fixed-strings 'ok    a backup is encrypted, and holds no readable company name' "$scratch/said" ||
  fail 'hardening.sh did not look into the backup'
cp "$scratch/plain.sql" "$scratch/plain.age"
cp "$scratch/backup.age.files" "$scratch/plain.age.files"
if infra/hardening.sh "$scratch/plain.age" >"$scratch/said" 2>&1; then fail 'hardening.sh accepts a backup in clear'; fi
grep --quiet --line-regexp 'Hardening check failed: 1 problem(s).' "$scratch/said" ||
  fail "hardening.sh refused the backup in clear for another reason: $(cat "$scratch/said")"
echo 'hardening.sh refuses a backup in clear'
# A command that fails finds no secret. Some machines have Docker give the image unpacked: gzip then has nothing to do.
for name in od gzip; do
  mkdir "$scratch/no-$name"
  printf '#!/bin/sh\n: >"%s"\nexit 2\n' "$root/$scratch/no-$name/called" >"$scratch/no-$name/$name"
  chmod 755 "$scratch/no-$name/$name"
  status=0
  PATH=$root/$scratch/no-$name:$PATH infra/hardening.sh >"$scratch/said" 2>&1 || status=$?
  if [ ! -e "$scratch/no-$name/called" ]; then continue; fi
  [ "$status" -ne 0 ] || fail "hardening.sh says that all is well although $name fails"
  grep --quiet --fixed-strings 'FAIL  app: the image holds no secret: this could not be checked' "$scratch/said" ||
    fail "hardening.sh does not say what it could not check without $name: $(cat "$scratch/said")"
done
echo 'hardening.sh fails, and says so, when it cannot look for the secrets'

step 'Back up a second time, with an index that takes minutes to build'
# It is fast until its row is there, so that only a restore has to wait.
sql "
  create table smoke_slow (value text not null);
  create function smoke_wait(value text) returns text language sql immutable as 'select value';
  create index smoke_slow_index on smoke_slow (smoke_wait(value));
  insert into smoke_slow (value) values ('slow');
  create or replace function smoke_wait(value text) returns text language plpgsql immutable as
    'begin perform pg_catalog.pg_sleep(300); return value; end'"
BACKUP_RECIPIENT=$recipient infra/backup.sh "$scratch/later.age"

step 'Destroy every volume and start the database alone'
docker compose down --volumes
start_stack db
[ "$(count_tables)" = 0 ] || fail 'the database is not empty after the destruction of the volumes'

step 'Check that a changed backup is refused'
other_files='The files do not match their .mac file, or belong to another dump'
copy_backup "$scratch/backup.age" "$scratch/changed.age"
change_last_byte "$scratch/backup.age" "$scratch/changed.age"
check_restore_refusal "$scratch/changed.age" 'The backup does not match its .mac file'
copy_backup "$scratch/backup.age" "$scratch/changed-files.age"
change_last_byte "$scratch/backup.age.files" "$scratch/changed-files.age.files"
check_restore_refusal "$scratch/changed-files.age" "$other_files"
echo 'restore.sh refuses a backup with one byte changed, and nothing is restored'

step 'Check that the files of another backup are refused'
copy_backup "$scratch/backup.age" "$scratch/mixed.age"
for ending in .files .files.mac; do cp "$scratch/later.age$ending" "$scratch/mixed.age$ending"; done
check_restore_refusal "$scratch/mixed.age" "$other_files"
echo 'restore.sh refuses the files of another backup, and nothing is restored'

step 'Check that a backup that is not whole is refused'
for ending in .mac .files .files.mac; do
  copy_backup "$scratch/backup.age" "$scratch/partial.age"
  rm "$scratch/partial.age$ending"
  check_restore_refusal "$scratch/partial.age" "partial.age$ending does not exist."
done
echo 'restore.sh refuses a backup without one of its four files, and nothing is restored'

step 'Check that a restore that fails halfway leaves nothing behind'
# The files are restored first. This schema then stops the restore of the database, which makes one of that name.
sql 'create schema auth'
check_restore_refusal "$scratch/backup.age" 'The database is still empty, and the volume of the files was emptied again.'
sql 'drop schema auth'
echo 'The files that were restored are removed again'

step 'Interrupt a restore while the database builds an index'
start_slow_restore "$scratch/later.age"
[ -n "$(files_in_volume)" ] || fail 'the files are not restored before the database'
kill -INT -- "-$slow_restore"
if wait "$slow_restore"; then fail 'restore.sh says that all is well although it was interrupted'; fi
grep --quiet --fixed-strings 'The database is still empty, and the volume of the files was emptied again.' "$scratch/said" ||
  fail "restore.sh does not say what the interruption left: $(cat "$scratch/said")"
[ "$(count_restores)" = 0 ] || fail 'the database goes on with a restore that was interrupted'
[ "$(count_tables)" = 0 ] || fail 'the database is not empty after a restore that was interrupted'
[ -z "$(files_in_volume)" ] || fail 'the volume of the files is not empty after a restore that was interrupted'
echo 'restore.sh ends the work of the database, and leaves nothing behind'

step 'Lose the connection to Docker when the database has just been restored'
# This docker reports an error once pg_restore has done all its work.
docker_path=$(command -v docker)
mkdir "$scratch/bin"
cat >"$scratch/bin/docker" <<SCRIPT
#!/usr/bin/env bash
"$docker_path" "\$@" || exit
case " \$* " in *' pg_restore --username '*) exit 1 ;; esac
SCRIPT
chmod 755 "$scratch/bin/docker"
if output=$(PATH=$root/$scratch/bin:$PATH BACKUP_IDENTITY_FILE=$scratch/identity.txt \
  infra/restore.sh "$scratch/backup.age" 2>&1); then
  fail 'restore.sh did not see that the connection was lost'
fi
grep --quiet --fixed-strings 'The database was restored all the same, and all the files are there.' <<<"$output" ||
  fail "restore.sh does not say that the database was restored: $output"
[ "$(name_in_database)" = "$company_name" ] || fail 'the company is not in the database'
kept=$(files_in_volume)
grep --quiet --fixed-strings "${receipt##*/}" <<<"$kept" || fail 'the database was restored, and its files were removed'
grep --quiet --fixed-strings '/.restored' <<<"$kept" || fail 'the clean-up is no longer suspended'
if grep --quiet --fixed-strings '/.restoring' <<<"$kept"; then fail 'a restore that is whole still counts as cut off'; fi
echo 'The database and its files are both kept'
docker compose down --volumes
start_stack db

step 'Kill a restore, and check that the files it leaves are not taken for whole'
start_slow_restore "$scratch/later.age"
kill -KILL -- "-$slow_restore"
wait "$slow_restore" 2>/dev/null || true
[ "$(count_restores)" = 1 ] || fail 'the database did not go on, so this step proves nothing'
# As if the server had stopped while this file was being written.
# shellcheck disable=SC2016 # The variables belong to the shell of the container.
in_new_app sh -c 'file=$(find /data/files -name "$1") && [ -s "$file" ] && : >"$file"' sh "${receipt##*/}" ||
  fail 'the killed restore had not restored the receipt'
if output=$(BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh --without-files "$scratch/backup.age" 2>&1); then
  fail 'restore.sh restored the database over a part of the files'
fi
grep --quiet --fixed-strings 'the volume holds only a part of its files' <<<"$output" ||
  fail "restore.sh refused with another message: $output"
[ "$(count_restores)" = 0 ] || fail 'the database goes on with the restore that was killed'
[ "$(count_tables)" = 0 ] || fail 'the database is not empty after a restore that was killed'
grep --quiet --fixed-strings '/.restoring' <<<"$(files_in_volume)" || fail 'the mark of the killed restore is gone'
echo 'restore.sh refuses to keep them. The next step restores everything over them'

step 'Restore, while the files are overwritten as soon as they are being checked'
copy_backup "$scratch/backup.age" "$scratch/overwritten.age"
BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$scratch/overwritten.age" |
  while IFS= read -r line; do
    printf '%s\n' "$line"
    if [ "$line" = 'Checking the backup' ]; then
      for ending in '' .files; do echo 'overwritten' >"$scratch/overwritten.age$ending"; done
    fi
  done | tee "$scratch/said"
for ending in '' .files; do
  [ "$(cat "$scratch/overwritten.age$ending")" = 'overwritten' ] || fail 'a file was not overwritten during the restore'
done
grep --quiet --line-regexp 'Missing files: 0' "$scratch/said" || fail 'restore.sh does not say that no file is missing'
grep --quiet --fixed-strings 'removing the files that it left' "$scratch/said" ||
  fail 'restore.sh does not say that it removes what the killed restore left'
if grep --quiet --fixed-strings '/.restoring' <<<"$(files_in_volume)"; then fail 'the mark of the restore is still there'; fi
[ -z "$(find . -maxdepth 1 -name '.reimbear-restore.*')" ] || fail 'a copy of a backup was left behind'

step 'Start the whole stack on the restored database'
start_stack
wait_for_health || fail "no healthy answer from $url/api/health after the restore"

step 'Sign in to the restored installation, with the password and a code'
as administrator
sign_in "$email" "$totp_secret"
answer=$(api GET /api/audit-events/check) || fail 'the activity log cannot be checked'
[ "$answer" = '{"ok":true}' ] || fail "the restored activity log does not verify: $answer"
answer=$(api GET /api/companies/current) || fail 'the restored company does not open'
[ "$(property name <<<"$answer")" = "$company_name" ] || fail "the restored company has another name: $answer"
echo 'The company, its administrator with the second factor, and the activity log are back'

step 'Open the receipt'
[ "$(sql "select encode(sha256, 'hex') from app.receipt where object_key = '$receipt'")" = "$receipt_digest" ] ||
  fail 'the row of the receipt is not in the restored database'
[ "$(digest_of_file "$receipt")" = "$receipt_digest" ] || fail 'the restored receipt does not open'
echo 'The receipt opens, and is the same byte for byte'

step 'Open the receipt and the payment file of whoever was paid back'
as employee
sign_in employee@reimbear.example "$employee_secret"
api GET "/api/receipts/$photo/original" --output "$scratch/restored.png" >/dev/null || fail 'the restored receipt does not open'
cmp "$scratch/photo.png" "$scratch/restored.png" || fail 'the restored receipt is another file'
as accountant
sign_in accountant@reimbear.example "$accountant_secret"
api GET "/api/payments/$payment/file" >"$scratch/restored.xml" || fail 'the restored payment file does not open'
# The same message: a bank that has it already recognises it.
cmp "$scratch/payment.xml" "$scratch/restored.xml" || fail 'the restored payment file is another one'
echo 'The employee opens the photo, and the accountant the same payment file as before'

step 'Check that a second restore is refused'
if BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$scratch/backup.age" 2>/dev/null; then
  fail 'restore.sh accepted a database that already has tables'
fi
echo 'restore.sh refuses a database that already has tables'

step 'Lose the database alone, long after the backup'
docker compose exec --no-TTY app node dist/cli/check-files.js --confirm
later=$(store_file) || fail 'the application cannot store a file after a restore'
later=${later% *}
later_name=${later#*/}
in_app "await utimes('/data/files/$company/${later_name%"${later_name#??}"}/$later_name', 0, 0)"
docker compose down
docker volume rm "${COMPOSE_PROJECT_NAME}_db_data" >/dev/null
start_stack db

step 'Check that files are not restored over others'
if output=$(BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh "$scratch/backup.age" 2>&1); then
  fail 'restore.sh restored files over others'
fi
grep --quiet --fixed-strings 'already holds files' <<<"$output" || fail "restore.sh refused with another message: $output"
[ "$(count_tables)" = 0 ] || fail 'the database is not empty after restore.sh refused to restore over files'
echo 'restore.sh refuses a volume that already holds files'
# A mark that was made for the lost database says nothing about files that people may have stored since.
in_new_app sh -c 'echo 1 >/data/files/.restoring'
for option in '' --without-files; do
  # shellcheck disable=SC2086 # No argument when there is no option.
  if output=$(BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh $option "$scratch/backup.age" 2>&1); then
    fail 'restore.sh trusted the mark of a restore into another database'
  fi
  grep --quiet --fixed-strings 'An earlier restore into another database was cut off' <<<"$output" ||
    fail "restore.sh refused with another message: $output"
done
grep --quiet --fixed-strings "$later_name" <<<"$(files_in_volume)" || fail 'restore.sh removed files that people stored'
in_new_app rm /data/files/.restoring
echo 'restore.sh does not remove them for an old mark either'

step 'Restore the database alone, and check that no file is lost'
rm "$scratch/backup.age.files" "$scratch/backup.age.files.mac"
BACKUP_IDENTITY_FILE=$scratch/identity.txt infra/restore.sh --without-files "$scratch/backup.age"
start_stack
# The backup does not know the file that came after it. It is very old, and nobody owns it.
in_app 'for (const task of cleanupTasks(deps)) await task.run()'
[ "$(sql 'select count(*) from app.file_removal')" = 0 ] || fail 'a file was put aside before anyone looked at the list'
listed=$(docker compose exec --no-TTY app node dist/cli/check-files.js)
grep --quiet --fixed-strings "orphan $later " <<<"$listed" || fail "the later file is not in the list: $listed"
grep --quiet --line-regexp 'Missing files: 0' <<<"$listed" || fail "a file is missing: $listed"
[ "$(digest_of_file "$receipt")" = "$receipt_digest" ] || fail 'the receipt does not open'
echo 'Every file is still there, and the one that nobody owns waits for an operator'

printf '\nSmoke test passed.\n'
