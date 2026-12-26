# Running Reimbear from source

This guide runs Reimbear on your own machine, to change it or to look at it. To install Reimbear for a company, follow the [self-hosting guide](self-hosting.md).

You need Node.js at the version in `.nvmrc`, `pnpm` at the version in `package.json`, and a Docker-compatible engine. All commands are run from the root of the repository.

## The first time

1. Install the dependencies.

   ```sh
   pnpm install
   ```

2. Start the services that Reimbear needs: a database, a mail catcher and a single sign-on server.

   ```sh
   docker compose --file compose.dev.yaml up --detach --wait
   ```

   The single sign-on server takes 1 GB of memory. Unless you work on single sign-on, you can leave it out: add `db mail` at the end of the command.

3. Write the settings of the server in `apps/api/.env`, which Git ignores. The passwords are those of `compose.dev.yaml`; the secret key is yours.

   ```sh
   cat > apps/api/.env <<EOF
   PUBLIC_URL=http://localhost:5173
   OWNER_DATABASE_URL=postgres://postgres:reimbear-dev@localhost:5432/reimbear
   DATABASE_URL=postgres://reimbear_app:reimbear-dev@localhost:5432/reimbear
   AUTH_DATABASE_URL=postgres://reimbear_auth:reimbear-dev@localhost:5432/reimbear
   JOBS_DATABASE_URL=postgres://reimbear_jobs:reimbear-dev@localhost:5432/reimbear
   SECRET_KEY=$(head -c 32 /dev/urandom | base64)
   SETUP_TOKEN=the-setup-token-of-my-own-machine
   SMTP_URL=smtp://localhost:1025
   MAIL_FROM=reimbear@localhost
   SSO_PRIVATE_ORIGINS=http://localhost:8081
   EOF
   ```

   `PUBLIC_URL` is the address of the web app, not the one of the server: the server accepts changes from that origin only, and the browser sees the web app. The key encrypts what is stored, so keep the same one as long as you keep the database.

4. Create the tables. Do it again each time the migrations change.

   ```sh
   pnpm --filter @reimbear/api migrate
   ```

## Each time

Start the server, then the web app, each in its own terminal. Both follow the changes you make to the code.

```sh
pnpm --filter @reimbear/api dev
```

```sh
pnpm --filter @reimbear/web dev
```

Open <http://localhost:5173>. With a new database, Reimbear asks for its first company: the setup token is the one in `apps/api/.env`.

| Address | What is there |
|---|---|
| <http://localhost:5173> | The web app, which sends the requests under `/api` to the server |
| <http://localhost:5173/dev/components> | Every component, for visual review |
| <http://localhost:8025> | The emails that Reimbear sent. None is delivered |
| <http://localhost:8081> | The single sign-on server (administrator `admin`, password `reimbear-dev`) |

To start again from nothing, remove the services with their data, then go back to step 2:

```sh
docker compose --file compose.dev.yaml down --volumes
```

## When the API changes

The web app takes its types from the OpenAPI document of the server. After a change to a route, write both again and commit them with the change:

```sh
pnpm generate
```

A test fails when they are out of date. Another one fails when a refusal has a new code without a message in `apps/web/src/i18n/locales/<language>/errors.json`, in the four languages.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

The tests of the API start containers of their own, so Docker must be running. To run a few tests, name their files: `pnpm --filter @reimbear/web test guards`.
