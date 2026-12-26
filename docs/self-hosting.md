# Self-hosting Reimbear

This guide installs Reimbear on your own server with Docker Compose: a proxy, the application and its database.

> **Reimbear is not ready for production.** Today the application only answers a health check. Signing in, companies, email and encrypted fields come with the next versions: this guide already describes the installation they will run in. There is no release yet, so the image is built on your server from the source code.

## What you need

- A Linux server, x86-64 or arm64, with 2 GB of memory and about 5 GB of free disk space for the images and the build, plus room for your data.
- Docker Engine 27.1 or later with its Compose plugin, and a user who may run `docker`.
- Git and Bash.
- A name for the installation, for example `expenses.example.com`, that points to the server. Ports 80 and 443 must be reachable from the internet if the bundled proxy is to get its certificate by itself.
- A mail server (SMTP) that Reimbear may send through.

The stack is tested with Docker Engine 29.5 and Compose 5.8. It has not been tried yet on a server with SELinux, nor with rootless Docker.

To try Reimbear on your own computer, Docker Desktop or Colima is enough, and the name `localhost` works without any of the above.

## Install

1. Get the code.

   ```sh
   git clone https://github.com/Kantw00/Reimbear.git reimbear
   cd reimbear
   ```

   Every command of this guide is run from this folder.

2. Create the settings file and open it in an editor.

   ```sh
   cp .env.example .env
   ```

   Set `SITE_ADDRESS` to the name of the installation, `PUBLIC_URL` to the same name with `https://` in front, and `MAIL_FROM` to the sender of the emails. Every setting is explained in the file. No secret goes into it.

3. Create the secrets.

   ```sh
   infra/init-secrets.sh
   ```

   The script writes random secrets to the `secrets` folder and never changes one that exists. Without them, the next step stops and names this command.

4. Build the image and start everything. The first build takes a few minutes.

   ```sh
   docker compose up --detach --build --wait
   ```

5. Check that Reimbear answers. Replace the name with yours.

   ```sh
   curl https://expenses.example.com/api/health
   ```

   The answer is `{"status":"ok"}`.

Then set up [email](#email) and [backups](#backup-and-restore), and keep a copy of the [secrets](#secrets) somewhere else.

### On your own computer

With `SITE_ADDRESS=localhost`, the proxy signs its certificate with an authority of its own, which no browser and no tool trusts. To check the answer, give that authority to `curl`:

```sh
docker compose exec proxy cat /data/caddy/pki/authorities/local/root.crt >"$HOME/reimbear-local-root.crt"
curl --cacert "$HOME/reimbear-local-root.crt" https://localhost/api/health
```

If ports 80 and 443 are taken, set `HTTP_PORT` and `HTTPS_PORT` in `.env` to free ones, for example 8080 and 8443, and add the HTTPS port to `PUBLIC_URL` and to the address above: `https://localhost:8443`. Use other ports for a trial only: the proxy always redirects HTTP to port 443.

## HTTPS

Reimbear is served over HTTPS only. There are two ways to get there.

### With the bundled proxy

This is what the installation above does. The proxy is Caddy. For a public name, it gets a certificate from Let's Encrypt by itself and renews it. For that, the name must point to the server, and ports 80 and 443 of the server must be reachable from the internet.

The proxy redirects HTTP to HTTPS, tells browsers to use HTTPS only for a year (HSTS), refuses request bodies over 25 MB, and passes the address of the client to the application.

The bundled proxy does not cover a name that is only known inside your network, or an IP address: Let's Encrypt cannot check those. Use your own proxy and your own certificate for them.

### With your own proxy

If the server already has a proxy, Reimbear can run behind it. The bundled proxy is then not started, and the application listens on the server itself only, on `127.0.0.1:3000`. Your proxy must run on the same server.

1. Create a file named `compose.override.yaml` beside `compose.yaml`, with this content:

   ```yaml
   services:
     # The bundled proxy is never started.
     proxy:
       profiles:
         - bundled-proxy
     # The application can be reached from this server only.
     app:
       ports:
         - 127.0.0.1:3000:3000
   ```

2. Tell the application which address your proxy reaches it from, so that it believes the client address your proxy passes, and no one else's. Connections through the published port come from the first address of the network that `EDGE_PREFIX` names. Add this line to `.env`:

   ```sh
   TRUSTED_PROXIES=10.213.86.1
   ```

3. If the bundled proxy is already running, remove it:

   ```sh
   docker compose rm --stop --force proxy
   ```

4. Start the stack, then check the application from the server:

   ```sh
   docker compose up --detach --build --wait
   curl http://127.0.0.1:3000/api/health
   ```

5. Configure your proxy to:

   - send every request for your name to `http://127.0.0.1:3000`, with the `Host` header unchanged;
   - serve HTTPS only, redirect HTTP to HTTPS, and send the `Strict-Transport-Security` header;
   - pass the address of the client in `X-Forwarded-For` and the scheme in `X-Forwarded-Proto`, replacing whatever the request brought;
   - refuse request bodies over 25 MB.

`SITE_ADDRESS`, `HTTP_PORT` and `HTTPS_PORT` are not used in this layout. `PUBLIC_URL` still is: it stays the address that people type.

## Email

Reimbear sends its emails through your mail server and through nothing else.

1. Write the address of the mail server, with its user and password, in `secrets/smtp_url`, on a single line:

   ```
   smtps://user:password@smtp.example.com:465
   ```

   The address starts with `smtps://` or `smtp://`. A character such as `@` or `:` inside the user or the password is written in its percent form (`%40`, `%3A`).

2. Set `MAIL_FROM` in `.env` to an address that your mail server accepts as sender.

3. Start the application again, so that it reads both:

   ```sh
   docker compose up --detach --force-recreate --wait app
   ```

## Updates

Make a [backup](#back-up) first. Then get the new code, rebuild and restart:

```sh
git pull
docker compose up --detach --build --wait
```

The versions of the proxy, of the database and of the application's dependencies are fixed in the repository, so they change only when you run these commands.

An update can bring new settings. They are explained in `.env.example`: compare it with your `.env`.

## Backup and restore

A backup is one file: a copy of the whole database, encrypted with [age](https://age-encryption.org) for a public key. Only the matching private key can open it. The server holds the public key only, so someone who breaks into the server cannot read your older backups.

The tools run from the Reimbear image: nothing else has to be installed.

### Create the backup key, once

```sh
(umask 077 && docker run --rm --entrypoint age-keygen reimbear:local >"$HOME/reimbear-backup-key.txt")
```

The command writes the private key to the file and shows the public key, which starts with `age1` and is about 2,000 characters long. Let the shell copy the public key to `.env`:

```sh
echo "BACKUP_RECIPIENT=$(sed -n 's/^# public key: //p' "$HOME/reimbear-backup-key.txt")" >>.env
```

Then move `reimbear-backup-key.txt` to a safe place that is not this server, for example a password manager, and delete it from the server. Without it, no backup can be restored.

### Back up

The stack must be running.

```sh
mkdir -p "$HOME/reimbear-backups"
infra/backup.sh "$HOME/reimbear-backups/reimbear-$(date +%F).age"
```

The script never writes over an existing file. Run it on a schedule, for example every night with cron, and copy the files to another machine: a backup that stays on the server is lost with it.

The backup holds the database and nothing else. It does not hold the `secrets` folder or `.env`: see [Secrets](#secrets) for those.

### Restore

A backup is restored into an empty database only: on a new server, or after the volumes were removed. The script refuses a database that already has tables.

1. Install Reimbear as described in [Install](#install), with one difference: before running `infra/init-secrets.sh`, put your copy of `.env` back in place and unpack your copy of the `secrets` folder, as described in [Copy the secrets folder](#copy-the-secrets-folder). The script then changes no secret that is there. It closes the folder and makes the files readable by the containers again.

2. Bring the backup and the private key to the server, then restore:

   ```sh
   BACKUP_IDENTITY_FILE="$HOME/reimbear-backup-key.txt" infra/restore.sh "$HOME/reimbear-backups/reimbear-2027-01-15.age"
   ```

   On a computer with Docker Desktop or Colima, the private key must be in a folder that is shared with Docker.

3. Delete the private key from the server again.

A wrong key or a damaged file changes nothing: the database stays empty. Try a restore from time to time, on another machine: it is the only proof that your backups work.

## Secrets

The secrets are files in the `secrets` folder, beside `compose.yaml`. Each container gets only the ones it needs, as read-only files. None is in `.env`, in an environment variable or in the image.

| File | What it is |
|---|---|
| `secret_key` | The key that protects the encrypted data in the database: receipts, IBANs, API keys and single sign-on secrets. |
| `setup_token` | The token that is asked for once, when the first company is created. |
| `postgres_password` | The password of the PostgreSQL superuser, which owns the tables and makes the backups. |
| `owner_database_url`, `database_url`, `auth_database_url`, `jobs_database_url` | The four accounts that the application uses in the database, each with its own password. |
| `smtp_url` | The address of your mail server, with its password. The only file you write yourself. |

When a file is missing, the stack does not start. On an installation that already holds data, bring the file back from your copy instead of creating a new one: a new password does not open the existing database, and a new key does not read what the old one encrypted.

### What protects the files

The folder protects the files, not the files themselves. Only the owner of the folder can enter it. The files inside can be read by every user, on purpose: each container reads them as a user of its own, which is not their owner, and Docker Compose mounts the files as they are: it cannot give them to that user.

So a secret file is safe while it is in that folder, and only there. A copy outside it keeps its permissions: every user of the machine that the copy is on can read it.

- Keep the folder closed. `infra/init-secrets.sh` closes it on every run and warns when it found it open. `infra/hardening.sh` fails while the group or other users can enter it.
- Never copy a single file out of the folder. If you must, protect the copy at once with `chmod 600`.
- Copy the folder as a whole, as described below.

### Copy the secrets folder

Make one archive of the folder, which only you can read:

```sh
(umask 077 && tar -czf "$HOME/reimbear-secrets.tar.gz" secrets)
```

The archive is not encrypted: whoever can read it has every secret. Move it off the server to a place that encrypts what it holds, for example a password manager or an encrypted disk, then delete it from the server.

To put the folder back, on a new server or after a loss, unpack the archive in the Reimbear folder and run the script that created the secrets:

```sh
tar -xzf "$HOME/reimbear-secrets.tar.gz"
infra/init-secrets.sh
```

The script changes no secret. It closes the folder and makes the files readable by the containers again, whatever the copy did to their permissions.

### Keep the secret key apart from the backups

Keep a [copy of the `secrets` folder](#copy-the-secrets-folder) outside the server, and keep it in a different place from the backups and from the backup key.

- **You need the copy.** Encrypted data can only be read with `secret_key`. If the server is lost and the key with it, the receipts and IBANs in your backups are lost too, for good: nobody can recover them, not even the Reimbear project.
- **It must not sit with the backups.** A backup is protected twice: the file is encrypted with age, and the sensitive data inside it with `secret_key`. Someone who gets hold of a backup, and even of the backup key, still cannot read a receipt or an IBAN. That second protection is gone if `secret_key` is stored beside the backups.

## Hardening

The stack ships with these protections. Nothing has to be switched on.

- **One way in.** Only the proxy publishes ports. The database is on a network of its own with the application: it has no route to the internet and cannot be reached from the server itself, let alone from outside.
- **Locked-down containers.** Every container has a root file system that cannot be written, no Linux capability, no way to gain privileges, a memory limit and a process limit, and a user that is not root. None can reach the Docker socket.
- **Secrets as files.** No secret is in an environment variable, in the image or in the output of `docker inspect`. The files are in a folder that only its owner can enter.
- **Fixed versions.** Every image is pinned by its digest, and every dependency by the lockfile. The Reimbear image holds the dependencies that the application runs with and no Node.js package manager. It is scanned for known flaws each time the code changes.
- **A strict proxy.** HTTPS only, HSTS, a limit on request bodies, and forwarding headers that a client cannot forge: the application believes the proxy only.
- **Encrypted backups**, which the server itself cannot decrypt.
- **Bounded logs.** Each container keeps at most 50 MB of logs.

To check them on your own installation while it runs:

```sh
infra/hardening.sh
```

The script prints one line for each check and fails if one does not hold. It changes nothing.

### The limit of this protection

Whoever controls the server and holds the secret key can read the data. That means the administrators of the server, anyone who may run `docker` on it, and your hosting provider.

The protections above limit what an attacker gains from a flaw in one container, and encryption protects a stolen database, disk or backup. Neither protects against someone who has taken over the server itself.

To report a security problem, see the [security policy](../SECURITY.md).
