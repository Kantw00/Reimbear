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

## Numbers, amounts and days

They are written as in the country of the company, in the language of the person: `localeOf` of `@reimbear/core` decides how. In the web app, take the locale from `useLocale`, and write a day with `writeDay` and several with `writeDays`. The numbers that `t` is given, such as a `count`, are written so by themselves; those that only name something, such as the number of a payment, are listed in `apps/web/src/i18n/numbers.ts` and stay as they are. Never give the language alone to `Intl` or to `formatAmount`: a test fails when a file does.

## The cities, and the official nights

`packages/places` holds the cities of the world, by which an expense policy finds a place, and an official list of amounts for hotel nights. The server reads both from files of the package and asks nobody.

The cities come from [GeoNames](https://www.geonames.org/) and the codes of their airports from [OurAirports](https://ourairports.com/data/). Make the list again before a release, from files of the same day. They take about 1 GB, so keep them outside the repository:

```sh
folder=$(mktemp -d)
for file in cities500.zip alternateNamesV2.zip countryInfo.txt admin1CodesASCII.txt admin2Codes.txt; do
  curl --fail --location --output "$folder/$file" "https://download.geonames.org/export/dump/$file"
done
curl --fail --location --output "$folder/airports.csv" https://davidmegginson.github.io/ourairports-data/airports.csv
unzip -d "$folder" "$folder/cities500.zip"
unzip -o -d "$folder" "$folder/alternateNamesV2.zip"
pnpm --filter @reimbear/places make-cities "$folder" "$(date +%F)"
pnpm --filter @reimbear/places test
```

It writes `data/cities.tsv` and `data/regions.tsv`. Look at the difference before you commit it: a policy keeps the identifiers of its cities, so a city that goes is one that somebody may have chosen. The script stops when a correction in `scripts/by-hand.ts` no longer fits. It names the large airports that are near no city, and every airport that is more than 45 km from the city that it was given: look at each new one, and correct it by hand when it is for another city.

`data/official-nights-2026.tsv` is the list of the German Finance Ministry for 2026, in the order of its letter and in its words. For the letter of another year, write a new file in the same form, compare it row by row with the one before, and change its source in `src/official-nights.ts` and the count in the test. The amounts stay as they are printed. Do not take a list whose terms do not allow it to be passed on.

## An update brings the data along

A company that runs a released version updates with one command, and finds every expense, amount, receipt and setting as it left them. Nobody is ever asked to start again, or to export and import by hand. This holds for every version that was released, not only for the last one: an installation can be several versions behind.

So, for every change:

- **A migration that was released never changes.** What is stored differently from now on gets a new migration, which also carries over what is there already: it fills the new column from the old one, converts the old values, moves the rows. It runs as a whole or not at all.
- **The same goes for what is stored outside the tables:** the files of the receipts, each version of a report that was sent, the secrets, the settings in `.env`. A new form reads the old one, or the update converts it.
- **What was sent keeps the rules of its day.** An update never judges, prices or books again what a person has sent, approved or paid.
- **The API keeps answering older clients.** New fields are optional in requests, and answers only gain fields: an app on a phone is updated later than its server, or earlier.
- **Where a value cannot be carried over,** the version is not ready. If there is truly no way, the notes of the release say what is lost before anybody updates, and the update refuses to run until an administrator has said yes.

A test holds this. `apps/api/test/fixtures/` has, for each released version, a database as that version left it, with companies, expenses, reports and payments in it, and every answer that the version gave about them. `apps/api/test/update-from-<version>.test.ts` brings it to the code of today and compares each answer, export and file for the bank: nothing may differ but new fields. `SOURCE.md` beside each database says how it was made. When a version is released, its database is added there, and the tests of the earlier versions stay.

While a version is not released, its own migrations can still change. From the day of the release they cannot.

## The reading of receipts

The tests play the provider, and cannot tell whether the real one takes our instructions and understands them. After a change of `packages/reading/src/claude.ts` or `schema.ts`, have the invented papers in `packages/reading/examples` read for real, with a key of your own. It costs less than a cent:

```sh
ANTHROPIC_API_KEY=... pnpm --filter @reimbear/reading try-examples
```

It names what came out otherwise than it has to, and ends with an error then. `try <picture>` shows all that is read on a receipt of yours. After a change of a paper, `draw-examples` draws the pictures again, with the browser of the [browser tests](#the-browser-tests).

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

The tests of the API start containers of their own, so Docker must be running. To run a few tests, name their files: `pnpm --filter @reimbear/web test guards`.

## The browser tests

They use the built web app in Chromium, on a real server that runs from source, with a database, a mail server and a single sign-on server in containers. The receipts are read by a stand-in, so nothing reaches the internet and nothing is billed.

```sh
pnpm --filter @reimbear/e2e exec playwright install --only-shell chromium
pnpm build
pnpm e2e
```

The first command is needed once, and again when the version of Playwright changes. Build again after each change to the web app: the tests refuse to start on a build that is missing or older than its source, and name the file that is newer. All of them take about three minutes.

Each file has a server and an empty database of its own, on the ports 43117, 43118 and 43119, which have to be free. The tests of a file follow each other in one company, so run a file as a whole:

| Command | What it goes through |
|---|---|
| `pnpm e2e --project foundation` | From the set-up to single sign-on: accounts, invitations, roles |
| `pnpm e2e --project expenses` | From the photo of a receipt to the payment file, every page of each role, and what nobody may see |
| `pnpm e2e --project anywhere` | A company in Los Angeles and one in Tokyo, from the set-up to "paid" |
| `pnpm e2e --project runner` | What the tests say when something breaks |

A test that fails says at which address and under which heading each open page was. A test also fails when a page had an error that nothing caught, when the browser refused something that the page asked for, or when an answer came without its Content-Security-Policy. `e2e/test-results` then holds a trace of every step: open it with `pnpm --filter @reimbear/e2e exec playwright show-trace <file>`.

To stop a run, press Ctrl+C or send SIGTERM to `pnpm e2e`. It takes a few seconds, because the servers, the containers and the files are removed first. SIGKILL gives it no time for that.

## The pictures of the README

They are taken from the real app, on the server and the database of the browser tests. The company, its people, the shops and the amounts are invented. Take them again after a change to a page that they show, then look at each before you commit it:

```sh
pnpm build
pnpm --filter @reimbear/e2e pictures
```

The command writes the files in `docs/images`, and refuses one of 300 kB or more. It uses the port 43118, so it does not run beside `pnpm e2e`. The days on the pictures are those before today. What happens in the company is in `e2e/pictures.spec.ts`, and its receipts are in `e2e/support/shown-receipts.ts`.
