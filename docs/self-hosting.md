# Self-hosting Reimbear

This guide installs Reimbear on your own server with Docker Compose: a proxy, the application and its database.

> **This is the first version.** Try it beside your present way of working for one month, and have an accountant check your settings before you rely on it. What Reimbear does and does not do yet is in the [README](../README.md).

1. [Install](#install) Reimbear with two commands.
2. [Create your company](#create-your-company) in the browser.
3. [Make the teams and invite people](#teams-and-people).
4. Set up the [backups](#backup-and-restore), and keep a [copy of the secrets](#copy-the-secrets-folder) somewhere else.

## What you need

- A Linux server, x86-64 or arm64, with 2 GB of memory and about 5 GB of free disk space for the images and the build, plus room for your data.
- Docker Engine 28.0 or later with its Compose and Buildx plugins, and a user who may run `docker`. `docker version` shows the version of the engine, under "Server". An older one cannot make the closed network of the database.
- Git and Bash.
- A name for the installation, for example `expenses.example.com`, that points to the server. Ports 80 and 443 must be reachable from the internet if the bundled proxy is to get its certificate by itself.
- A mail server (SMTP) that Reimbear may send through. Invitations and new passwords go by email.

**Where the server stands.** Reimbear runs in any country. Some tax offices want the records of a company kept in their own country, or want to be asked before they are kept elsewhere, for example those of [Canada](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/keeping-records/where-keep-your-records-long-request-permission-destroy-them-early.html) and [New Zealand](https://www.ird.govt.nz/managing-my-tax/record-keeping). Ask your accountant before you rent a server abroad.

The server needs access to the internet to build the image. Afterwards it connects to your mail server, to the European Central Bank and the European Commission for the exchange rates, to Let's Encrypt for the certificate, and to your identity provider if you use one with OpenID Connect. For a company that has its receipts read by AI, it connects to Anthropic too: see [Receipt reading](#receipt-reading). For a company that has the distance of its trips measured, it connects to Geoapify: see [The distance of trips](#the-distance-of-trips). It sends nothing to the Reimbear project.

The stack is tested with Docker Engine 29.5 and Compose 5.8. It has not been tried yet on a server with SELinux, nor with rootless Docker.

To try Reimbear on your own computer, Docker Desktop or Colima is enough, and the name `localhost` works without any of the above.

## Install

```sh
git clone https://github.com/Kantw00/Reimbear.git reimbear
reimbear/infra/install.sh
```

The installer first checks the machine, and changes nothing if something is missing. Then it asks for:

- the **address** of Reimbear, for example `expenses.example.com`, or `localhost` for a trial;
- the **sender** of the emails, for example `reimbear@example.com`;
- your **mail server**: its host and port, and the user and password if it asks for them. You can leave it out and [set it up later](#email).

It shows what it understood and starts once you say yes. The first time takes several minutes, because the image is built on your server from the source code. At the end, it gives you the address to open and the setup token, which is asked for once, when you [create your company](#create-your-company).

If the name does not point to the server yet, the installer says what to change and goes on: the proxy gets its certificate by itself once the name is right.

You can run the installer again at any time. It goes on where a run stopped, never changes a secret that exists, asks before it replaces a setting that you wrote, and leaves an installation that works alone.

The other commands of this guide are run from the folder `reimbear`:

```sh
cd reimbear
```

### From a script

If you have a mail server, first write its address, as described in [Email](#email), in a file that only you can read. Run this command, paste the address, press Enter, then Ctrl-D. This way, the password does not stay in the history of the shell:

```sh
(umask 077 && rm -f "$HOME/smtp-url" && cat >"$HOME/smtp-url")
```

With these options, the installer asks nothing:

```sh
reimbear/infra/install.sh --address expenses.example.com --mail-from reimbear@example.com \
  --smtp-url-file "$HOME/smtp-url" --yes
```

Then delete the file, which holds the password: the installer has copied the address to the `secrets` folder.

```sh
rm "$HOME/smtp-url"
```

Without `--smtp-url-file`, email is set up later. With `--yes`, the installer stops instead of replacing a setting, a port or a mail server that is already there.

### By hand

These steps do the same as the installer, for those who want to know or decide each one.

1. Get the code.

   ```sh
   (umask 022 && git clone https://github.com/Kantw00/Reimbear.git reimbear)
   cd reimbear
   ```

   With `umask 022`, every user of the server can read the code. The containers need that: they read the code as users of their own. Some servers are set up to keep new files private, which would stop the first start.

   The next commands are run from this folder.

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

   Five containers are started: `db`, `migrate`, `preview`, `app` and `proxy`. `migrate` creates the tables, then exits: `docker compose ps --all` shows it as `Exited (0)`, which is how it should be. The application starts only once `migrate` has succeeded. If it fails, see [When an update fails](#when-an-update-fails). If the message says that `db` is unhealthy, see [When the first start fails](#when-the-first-start-fails).

   To put a backup into the new installation, do not run this step: follow [Restore](#restore) instead.

5. Check that Reimbear answers. Replace the name with yours.

   ```sh
   curl https://expenses.example.com/api/health
   ```

   The answer is `{"status":"ok"}`.

Then set up [email](#email), if you left it out, and [create your company](#create-your-company).

### When the first start fails

The database is prepared once, the first time `db` starts. If that fails, for example because a container may not read a file under `infra`, the container starts again by itself, but the preparation is not repeated. The role that owns the database is then missing. `docker compose up` reports `db` as unhealthy, after two to three minutes, and starts neither `migrate` nor the application.

1. Read why it failed. The cause is near the beginning of the log, before the first line that says `Skipping initialization`.

   ```sh
   docker compose logs db
   ```

2. Fix the cause. If the log says `Permission denied` for `10-owner.sh`, make the code readable again:

   ```sh
   chmod go+r infra/db-init/10-owner.sh
   git ls-tree -r -t -z --name-only HEAD apps packages package.json pnpm-lock.yaml pnpm-workspace.yaml \
     tsconfig.base.json LICENSE | xargs -0 chmod go+rX
   ```

   This opens only the files that come with Reimbear, and none that you added.

3. Remove the unfinished database. **This command deletes every volume of the installation, with all its data. Run it on a new installation only**, never on one that has worked before.

   ```sh
   docker compose down --volumes
   ```

4. Start again, with the command of the step that failed.

If you used the installer, fix the cause and run it again instead of steps 3 and 4: it makes the database again, and only if it is empty.

### On your own computer

On a Mac and on Windows, Docker runs in a virtual machine, which sees only the folders that are shared with it. The installer stops at once if the folder of Reimbear is not one of them. Colima shares your home folder, unless `mounts` in `colima start --edit` names others. In Docker Desktop, the list is under Settings, Resources, File sharing.

With `SITE_ADDRESS=localhost`, the proxy signs its certificate with an authority of its own, which no browser and no tool trusts. To check the answer, give that authority to `curl`:

```sh
docker compose exec proxy cat /data/caddy/pki/authorities/local/root.crt >"$HOME/reimbear-local-root.crt"
curl --cacert "$HOME/reimbear-local-root.crt" https://localhost/api/health
```

If ports 80 and 443 are taken, give the installer free ones:

```sh
HTTP_PORT=8080 HTTPS_PORT=8443 reimbear/infra/install.sh
```

The installer writes them to `.env`, and asks before it replaces ports that you wrote there. By hand, set `HTTP_PORT` and `HTTPS_PORT` in `.env`, and add the HTTPS port to `PUBLIC_URL`. In both cases, add it to the address above: `https://localhost:8443`. Use other ports for a trial only: the proxy always redirects HTTP to port 443.

## Create your company

1. Open the address of Reimbear in a browser. On a new installation, it shows **Set up Reimbear**.
2. Enter the **setup token**. The installer showed it at the end, and this command shows it again:

   ```sh
   cat secrets/setup_token
   ```

3. Enter the name of your company, its country, its currency, its time zone and its language. Reimbear proposes them from your browser where it can. Check them: **the country and the currency cannot be changed later**. The time zone decides which day it is for your company. In the European Union and Switzerland, the official mileage rates count only if the company keeps its accounts in the currency of its country. Outside the European Union and Switzerland, the page also asks whether your company gets back the tax that it pays on purchases. If you do not know, say so: that can be changed.
4. Enter your own name, email address and a password of at least 12 characters. You become the first administrator.
5. Set up your **second factor**. Open an authenticator app on your phone, scan the code that Reimbear shows, and type the 6 digits of the app. Everyone who signs in with a password needs one.
6. Save the ten **recovery codes**, for example in a password manager. Each one signs you in once if you lose your phone, and they are never shown again.

The setup token works for the first company only: whoever has it afterwards can do nothing with it.

Then go through the settings with your accountant: **Categories**, **Policy and rules**, **Accounting** and **Mileage rates**. Reimbear names no account by itself. What else you enter depends on the country.

### In the European Union and Switzerland

Reimbear brings the VAT rates of the 28 countries, the official mileage rates where a country publishes one and the company keeps its accounts in the currency of that country, the years for which receipts are kept, and the file for the bank in euros and in Swiss francs. The VAT rates were read in official sources, the rest in public ones, not all of them official. No accountant has confirmed any of it yet. **Policy and rules** shows the sources for your country.

### In every other country

Reimbear has no rules for these countries, and guesses none. It brings what is the same everywhere: the reading of receipts, the exchange rates of the European Central Bank and of the European Commission, and a list to pay from with the account numbers that people use there. Your company enters the rest:

| What | Where | Until then |
|---|---|---|
| Tax rates, and the share that you claim back. Only if your company gets tax back | **Accounting** | Taxes stay in the cost, as the receipt prints them |
| What a kilometre or a mile pays. An administrator sets the first rate from the day of the oldest trip, because a trip needs a rate that counted on its day | **Mileage rates** | Nobody can enter a trip |
| How long receipts are kept | **Policy and rules** | Nothing that was sent is erased |
| The account that the company pays from, if you want the list | **Payments** | You pay each person yourself and mark it |

**My expenses** shows an administrator which rates and which period are still missing. The choice between kilometres and miles is on the page **Company**.

Several taxes on one price, as in Canada or India, are kept by name and amount, and are part of the cost: your company claims them back outside Reimbear. The [user guide](user-guide.md#what-reimbear-brings-and-what-you-enter) explains each of these, and what Reimbear does not do.

## Receipt reading

Reimbear fills in an expense from the photo of its receipt, in any language and any currency. An AI of Anthropic, Claude Haiku 5.5, reads the photo. It needs a key of your company, from an account in the [Claude Console](https://platform.claude.com/) with some credit on it. Reimbear works without one too: people then type the fields, and no image leaves your server.

An administrator enters the key on the page **Receipt reading**, where Reimbear tests it at once.

**What it costs.** About $0.001 for a receipt, so $1 for 1,000 receipts, at the prices of December 2026. Anthropic bills your company directly, and Reimbear adds nothing. To keep a mistake from costing much, Reimbear reads at most 10 million tokens a month for a company, which is about 1,100 receipts of one page, and 50 receipts a day for one person. The administrators are told when 80% of the month is used up.

**What leaves your server.** The image of the receipt, without the metadata of the photo, and nothing else about the person or the company. As with any request, Anthropic also sees the address of your server and whose key it is. Anthropic is an American company and stores data in the United States, which the law of your country may have conditions for. It does not serve every country either. [Personal data](personal-data.md#when-receipts-are-read-by-an-ai) says what to check before you add the key. No receipt of a person is read before that person was told so.

**Who decides.** The person checks the fields and can change each one. When the AI cannot be reached, nothing is blocked: the receipt is kept, and the fields can be typed.

The key is stored encrypted and never shown again. To give one key to every company of the installation, see [Several companies](#several-companies).

## The distance of trips

Reimbear can propose addresses while a person types where a trip started and ended, and measure the usual road between them. Geoapify, a provider of maps, finds the addresses and measures the road, with the data of OpenStreetMap. It needs a key of your company. Reimbear works without one too: people then type the distance, and no address leaves your server.

1. Create an account at [Geoapify](https://www.geoapify.com/), and a project in it. The project shows its API key.
2. An administrator enters the key in the settings, where Reimbear tests it at once.

**What it costs.** Nothing for most companies. The free plan of Geoapify has 3,000 credits a day, as read in December 2026, is open to companies and asks for no card. Each time that addresses are proposed takes one credit, and so does a road of up to 500 km. When the credits of the day are used up, people type the distance until the next day. One free account is for one company.

**What leaves your server.** To propose addresses: the text that the person typed, their language, and the country of the company, where addresses are looked for first. To measure a road: two points on the map and the kind of vehicle. Nothing else goes with it: no name, no day, no company and no reason for the trip. As with any request, Geoapify also sees the address of your server and whose key it is. An address can be somebody's home, and nothing in the request says so. Reimbear asks the servers of Geoapify that stay in the European Union.

**Who decides.** The person can change the distance that was measured. Whoever approves the trip then sees both, and also sees when a distance was typed although it could have been measured. When Geoapify cannot be reached, nothing is blocked: the distance can be typed.

**What a measure does not say.** It is the length of the usual road between two addresses, and no proof that the trip took place. When the road takes a ferry, the crossing can be counted in the distance.

The key is stored encrypted and never shown again. When Geoapify refuses it, the administrators get an email. If you host several companies, read [Several companies](#several-companies) before you give them one key. What is kept of an address, and how long, is in [Personal data](personal-data.md).

## Teams and people

Reimbear invites people by email, so [email](#email) must work first.

1. Open **Teams** and make a team for each group of people who have the same approver. The manager of the team approves its expenses.
2. Open **Members** and invite each person: their email address, their team and their roles. The link in the email works for seven days. Someone who is invited into a team needs no other setting.

| Role | What it adds |
|---|---|
| Employee | Sends expenses and gets the money back. |
| Manager | Approves the expenses of others, never their own. |
| Accountant | Reviews approved expenses, exports them and prepares the payments. |
| Administrator | Manages the members and the settings of the company. |

One person can have several roles. Give the role of administrator to two people: a company must keep one, and whoever is alone cannot be helped by a colleague.

## A lost second factor

Someone who lost their phone signs in with a recovery code, then sets up the second factor again on the new phone.

Someone who has no recovery code left needs you, because an account can belong to several companies and no administrator of one of them may open it. First make sure, by phone or in person, that the request really comes from them. Then run, with their address:

```sh
docker compose exec app node dist/cli/reset-second-factor.js anna@example.com
```

It signs them out everywhere, removes the second factor and the recovery codes, tells them by email, and writes an event to the activity log. The password stays. At the next sign-in, they set up a new second factor.

## Single sign-on

People can sign in with the account they already have at work, through SAML 2.0 or OpenID Connect: Microsoft Entra ID, Google Workspace, Okta, Keycloak and others. It is set up by an administrator of the company, under **Single sign-on**, and costs nothing more.

1. **Add a provider** and choose its kind. What each side needs from the other:

   | | From the identity provider to Reimbear | From Reimbear to the identity provider |
   |---|---|---|
   | SAML | Its entity ID, its sign-in URL and one to three signing certificates | The entity ID and the response URL, or the metadata URL that holds both |
   | OpenID Connect | Its issuer, a client ID and a client secret | The redirect URL |

   Reimbear shows its own values once the provider is saved. With SAML, the provider must sign with SHA-256 or stronger, must not encrypt the assertion, and must send the email address as the name ID or in an attribute that you name. A sign-in starts in Reimbear, not in the portal of the provider.

2. **Add the domain** of your people's addresses, what stands after the `@`. Reimbear shows a TXT record to add where you manage the DNS of the domain. For `example.com` it is named `_reimbear-verify.example.com`. Then let Reimbear check it: a new record can take an hour to be seen.

3. **Test** the provider. You sign in there once, and nothing changes for the others.

4. If you want, choose **Add people at their first sign-in**: anyone with an address at a verified domain then joins as an employee. Without it, invite them first.

Reimbear believes the provider about the addresses in your verified domains, also when it does not say whether it checked them, as many do not. Use a provider where an administrator sets the addresses, and not one where people can type any address as their own. Somebody whom the provider gives a new address cannot use an invitation sent to that address if it belongs to another Reimbear account: they are refused, and the invitation stays open for its owner.

### Require it

On the same page, single sign-on can be required: a password then no longer opens the company, and whoever signed in with one loses it at once. This needs a provider that passed its test, with a verified domain, and at least one administrator with **emergency access**, which is given under **Members**.

Emergency access is for the day the identity provider stops working. The person signs in with their password and the code of their app, and the session opens the company for **one hour**, then they have to sign in again. Each use is written to the activity log and emailed to every administrator.

### Stop using a provider

People who came by single sign-on have no password. Before you disable or delete a provider, the page says how many of them have no other way in. At that moment each of them gets an email that says what to do: ask for a link on the page **Forgot your password?**, choose a password, sign in, and set up a second factor with an authenticator app. Everything they saved is still there. This needs a [mail server](#email) that works.

As long as a provider is enabled, someone without a password who asks for a link is sent to the sign-in of the company instead, if one of its verified domains is that of their address, or if they have signed in through that provider before. The second holds even when their address changed at the provider or its old domain is no longer verified. So whoever you block at the provider does not come back in by email.

Someone without a password who is invited by a second company gets a link to choose one on the page of the invitation. That password opens the second company, and not the first one while its provider is enabled and answers for their address or knows them.

### A provider on your own network

For OpenID Connect, the application itself connects to the provider. It connects to public addresses over HTTPS only, so that nobody can use it to look around in your network. If your provider has a private address, name its origin in `.env`:

```sh
SSO_PRIVATE_ORIGINS=https://sso.internal.example.com
```

Several origins are separated by commas. Such an origin may also be `http://`, on a network that you trust. With `https://`, its certificate must come from a public authority: the application does not know an authority of your own. Then start the application again, so that it reads the setting:

```sh
docker compose up --detach --wait
```

With SAML, only the browsers of your people connect to the provider, so it can be anywhere they reach.

## HTTPS

Reimbear is served over HTTPS only. There are two ways to get there.

### With the bundled proxy

This is what the installation above does. The proxy is Caddy. For a public name, it gets a certificate from Let's Encrypt by itself and renews it. For that, the name must point to the server, and ports 80 and 443 of the server must be reachable from the internet. When it gets none, it tries again, less and less often. After you have corrected the name or opened the ports, make it try at once:

```sh
docker compose restart proxy
```

The proxy redirects HTTP to HTTPS, tells browsers to use HTTPS only for a year (HSTS), refuses request bodies over 25 MB, and passes the address of the client to the application.

The bundled proxy does not cover a name that is only known inside your network, or an IP address: Let's Encrypt cannot check those. Use your own proxy and your own certificate for them.

### IPv6

People can reach the bundled proxy over IPv6 too. The network between the proxy and the application has IPv6 for that reason: without it, Docker passes these connections on itself, everybody who uses IPv6 has the same address for Reimbear, and they share the limits on wrong passwords.

On a server whose kernel has IPv6 turned off, for example with `ipv6.disable=1`, Docker cannot make such a network, and says `Cannot read IPv6 setup for bridge`. The installer finds that out and sets `EDGE_IPV6=false` in `.env`. If you install by hand, or if an update stops with this message, do it yourself. When the server has IPv6 again, set it back to `true`, then run `docker compose up --detach --wait`.

If Docker is told to leave the firewall for IPv6 alone, with `"ip6tables": false` in `/etc/docker/daemon.json`, it passes the connections on itself in any case. Remove that line, or let the proxy listen on IPv4 only, with `HTTP_PORT=0.0.0.0:80` and `HTTPS_PORT=0.0.0.0:443` in `.env`. The name must then have no AAAA record.

### With your own proxy

If the server already has a proxy, Reimbear can run behind it. Install it [by hand](#by-hand), with the changes below made before the first start. The bundled proxy is then not started, and the application listens on the server itself only, on `127.0.0.1:3000`. Your proxy must run on the same server.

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

Reimbear sends its emails through your mail server and through nothing else. If you gave the installer your mail server, all of this is done. To set it up later, or to change it:

1. Write the address of the mail server, with its user and password, in `secrets/smtp_url`, on a single line:

   ```
   smtps://reimbear:your-mail-password@smtp.example.com:465
   ```

   A character such as `@` or `:` inside the user or the password is written in its percent form (`%40`, `%3A`). The password must have at least 8 characters, or `infra/hardening.sh` cannot check that it leaks nowhere.

   The connection to the mail server is encrypted:

   - `smtps://` is encrypted from the start, usually on port 465.
   - `smtp://` is encrypted with STARTTLS, usually on port 587. If the server does not offer STARTTLS, Reimbear refuses to send.

   There are two exceptions. A mail server on the loopback address may do without encryption, which serves development only: inside a container, `localhost` is the container itself. And an address that ends with `?ignoreTLS=true`, for example `smtp://mail.internal:25?ignoreTLS=true`, is used without encryption. Write that only for a mail relay on a network you trust: anyone on the way can read the emails and the links in them. A password is never sent over a connection that is not encrypted, so such a relay must accept emails without one.

2. Set `MAIL_FROM` in `.env` to an address that your mail server accepts as sender.

3. Start the application again, so that it reads both:

   ```sh
   docker compose up --detach --force-recreate --wait app
   ```

Reimbear says nothing in the browser when the mail server cannot be reached: it tries again by itself, for two days. The reason is in the log of the application:

```sh
docker compose logs app
```

## Other settings

These are in `.env`, where each one is explained. After a change, run `docker compose up --detach --wait`.

| Setting | What it does |
|---|---|
| `RATES` | `on`: Reimbear fetches the official exchange rates every day, from the European Central Bank and the European Commission. `off`: it fetches nothing, for a server without access to the internet. People then type what an expense in another currency cost them. |
| `STORAGE_PER_COMPANY` | How many gigabytes of files each company may keep, 20 by default. The images of its look count too. When it is full, new files are refused, and nothing is deleted. Check that the disk has room for it, and for the backups. |
| `LOG_LEVEL` | How much the application logs. |
| `SOURCE_URL` | Where people find the source code of what runs on your server. Set it if you changed the code: see below. |
| `APP_MEMORY`, `DB_MEMORY` | The memory limits of the application and of the database. |

### If you change the code

Reimbear is under the [AGPL-3.0](../LICENSE). You may change it, for yourself or for others. If people use your changed version over a network, your colleagues included, you owe them its source code, at no charge.

The app gives them the link: on the sign-in page behind "About Reimbear", and at the end of the page "Account". It leads to the public repository, at the commit that your image was built from. That is right for a clone that you did not change, whether it is at a release or between two, and wrong as soon as you change the code. So:

1. Put the source code of your version where the people who use it can get it, with everything needed to build it.
2. Write its address in `.env`, and change it with each version that you run:

   ```
   SOURCE_URL=https://code.example.com/our-reimbear/tree/v1.0.0-ours
   ```

3. Build your version and start it with `docker compose up --detach --build --wait --force-recreate`, then open the link.

The build reads the commit from the folder `.git` of the clone. If you got the code in another way, for example as an archive, or if you build from a second worktree of Git, it cannot know the commit, and the link leads to the tag of the version, such as `v1.0.0`. If your code is not exactly that of the tag, set `SOURCE_URL` too.

If you offer your version to others, give it its own name and logo too: see the [trademark policy](../TRADEMARK.md).

The same place links to the licences of the software by others that Reimbear holds. The build writes them, in `THIRD-PARTY-NOTICES.txt`: those of the packages, the font, the image libraries, the list of cities, age and Node.js. The system packages of Alpine Linux, which the image also holds, keep their own licences: `docker compose exec app apk list --installed` names them. If you give the image to someone, leave this file and `LICENSE` in it, and see what the licences of the system packages ask of you: several are under the GPL.

### Several companies

One installation can hold several companies, each closed to the others. A person can belong to more than one, with a single account. The web app has no page to create a second company yet: that takes `SIGNUPS=open` and a request to the API.

Whoever hosts several companies can give one AI key for all of them, and pay for all of them. The companies then neither see nor change the key, nor how much is read: 50 receipts a day for each person, and `READING_TOKENS_PER_COMPANY` tokens a month for each company. That is 10 million if `.env` does not say otherwise, which is about 1,100 receipts of one page. Set a spending limit in the Claude Console too.

1. Put the key in a file of the `secrets` folder. Run this command, paste the key, press Enter, then Ctrl-D:

   ```sh
   (umask 022 && cat >secrets/reading_api_key)
   ```

2. Create a file named `compose.override.yaml` beside `compose.yaml`. If you have one already, put these lines under the `services:`, `app:`, `environment:` and `secrets:` that are there: each of these names may stand only once in its place.

   ```yaml
   services:
     app:
       environment:
         READING_API_KEY_FILE: /run/secrets/reading_api_key
       secrets:
         - reading_api_key
   secrets:
     reading_api_key:
       file: ${SECRETS_DIR}/reading_api_key
   ```

3. Start the application again:

   ```sh
   docker compose up --detach --force-recreate --wait app
   ```

For [the distance of trips](#the-distance-of-trips), one free account of Geoapify is for one company. If you host several companies, give each its own key: its administrator enters it in the settings. To share one key between them, ask Geoapify first.

A shared key is given in the same way as that of the AI, in a file named `maps_api_key` that the setting `MAPS_API_KEY_FILE` names. Do the three steps with these two names in place of `reading_api_key` and `READING_API_KEY_FILE`. The companies neither see nor change the key, and each may ask Geoapify `MAPS_REQUESTS_PER_COMPANY` times a day, which is 2,500 if `.env` does not say otherwise. All of them share the credits of the key, so choose a number that fits what you agreed with Geoapify.

## Updates

The VAT rates and the mileage rates of the European Union and Switzerland are part of the code. A new official rate reaches your server only with an update, so update at least at the start of each year. In every other country, the rates are those that your company entered: change them yourself when they change.

Make a [backup](#back-up) first, and write down the version that works today. This command shows it:

```sh
git rev-parse HEAD
```

Then get the new code, rebuild and restart:

```sh
(umask 022 && git pull)
docker compose up --detach --build --wait --force-recreate
```

If `git pull` stops with an error, do not run the second command: it would build the old version again.

`--force-recreate` replaces every container, so Reimbear is away for a moment. Do not leave it out: Docker Compose 2.37.0 to 2.38.2 can otherwise build the new version and keep the old one running, without saying so.

The container `migrate` brings the database to the new version before the new application starts. Each migration is applied as a whole or not at all.

An update brings your data along, from any earlier version: you never have to start again, or to export and import anything by hand. If a version ever could not carry something over, its notes would say so before you update.

The versions of the proxy, of the database and of the application's dependencies are fixed in the repository, so they change only when you run these commands. The configuration of the proxy, `infra/Caddyfile`, comes with them too: it is built into the image of the proxy. If you change that file yourself, run the second command again, and keep a copy of your change elsewhere: no backup holds it, and `git pull` stops when an update changes the same file.

An update can bring new settings. They are explained in `.env.example`: compare it with your `.env`. If it brings a new secret, `infra/init-secrets.sh` creates it and changes no other.

### When an update fails

If `migrate` fails, the new application does not start, and the old one has already been stopped: Reimbear is away until you do one of the things below.

1. Read why. The log has one line, with the code of the error and the migration that it happened in, for example `Database error 22012 in the migration 0014_example.sql`. It holds nothing of your data.

   ```sh
   docker compose logs migrate
   ```

   Without the name of a migration, the database could not be reached or refused the connection: look at `docker compose logs db`.

2. Go back to the version that worked, with the name that you wrote down in place of `<version>`:

   ```sh
   (umask 022 && git checkout <version>)
   docker compose up --detach --build --wait --force-recreate
   ```

   The migration that failed left nothing behind. If others of the same update came before it, the old application may not work with them: then [restore](#restore) the backup that you made before the update, with the old version of the code.

3. Report the line in the [issues](https://github.com/Kantw00/Reimbear/issues), with the version that you came from and the one that you wanted. Once it is corrected, run `(umask 022 && git switch main)` and update again.

## Backup and restore

A backup is four files, which belong together:

- `<name>.age` is a copy of the whole database.
- `<name>.age.files` is a copy of the files that people stored, such as receipts and logos. It is made after the copy of the database, so that every file that the database names is in it.
- `<name>.age.mac` and `<name>.age.files.mac` prove that this installation made the two others, that they were made together, and that nobody changed them since. They are computed with a key derived from `secret_key`. A backup is never restored without them.

The first two are encrypted with [age](https://age-encryption.org) for a public key. Only the matching private key can open them. The server holds the public key only, so someone who breaks into the server cannot read your older backups. In the second one, each file is still encrypted as it is on the server: see [Keep the secret key apart from the backups](#keep-the-secret-key-apart-from-the-backups).

On the server, the tools run from the Reimbear image: nothing else has to be installed.

### Create the backup key, once

Create the key on another machine, for example your own computer, so that the private key is never on the server. [Install age](https://github.com/FiloSottile/age#installation) there, in version 1.4.0, which is the one on the server, or a later one. `age --version` shows it. Then run:

```sh
(umask 077 && age-keygen -o "$HOME/reimbear-backup-key.txt")
```

From version 1.4.0 on, this makes a key that is meant to resist quantum computers too, with a public key of about 2,000 characters. An older version makes a short one, of 62 characters, without that protection. The backups work with both.

The file holds the private key. Copy only the public key, which starts with `age1`, to the `.env` file of the server. This command does it from the other machine. Replace the user, the name of the server and the folder with yours:

```sh
age-keygen -y "$HOME/reimbear-backup-key.txt" | sed 's/^/BACKUP_RECIPIENT=/' |
  ssh you@expenses.example.com 'cat >>reimbear/.env'
```

Then move `reimbear-backup-key.txt` to a safe place, for example a password manager. Without it, no backup can be restored.

### Back up

The stack must be running.

```sh
mkdir -p "$HOME/reimbear-backups"
infra/backup.sh "$HOME/reimbear-backups/reimbear-$(date +%F).age"
```

The script writes the four files. It never writes over an existing file, nor through a link. For another backup on the same day, such as the one before an update, put the time in the name too:

```sh
infra/backup.sh "$HOME/reimbear-backups/reimbear-$(date +%F-%H%M).age"
```

Run it on a schedule. This line, added with `crontab -e`, makes a backup every night at 2:30. In a crontab, each `%` needs a `\` in front of it: without it, the command ends there.

```
30 2 * * * "$HOME/reimbear/infra/backup.sh" "$HOME/reimbear-backups/reimbear-$(date +\%F).age"
```

Copy the four files to another machine: a backup that stays on the server is lost with it. Each backup holds every file, so it takes as much room as all of them. Delete the old ones: Reimbear removes none.

The backup does not hold the `secrets` folder, `.env` or `compose.override.yaml`: see [Copy the secrets folder](#copy-the-secrets-folder) for those.

### Restore

A backup is restored into an empty database and an empty volume only. The script refuses a database that already has tables, and a volume that already holds files. On a server where Reimbear runs or ran, first bring the private key to it, and the four files of the backup if they are not there, as in step 2. Then [make room](#when-there-is-something-already), and go on with step 3. If the secrets on this server are not those of the backup, put your copy of them back before step 3, as in step 2. If only the database was lost, see [When the files are still there](#when-the-files-are-still-there).

1. On the new server, get the code. Do not run the installer: it would start the application on an empty database.

   ```sh
   (umask 022 && git clone https://github.com/Kantw00/Reimbear.git reimbear)
   mkdir -p "$HOME/reimbear-backups"
   cd reimbear
   ```

2. Bring your [copy of the secrets](#copy-the-secrets-folder), the four files of the backup and the private key to the server. From the machine that has them, with your user, the name of the server and the date of the backup:

   ```sh
   scp reimbear-secrets.tar.gz reimbear-backup-key.txt you@expenses.example.com:
   scp reimbear-2027-01-15.age* you@expenses.example.com:reimbear-backups/
   ```

   Then, on the server, in the folder `reimbear`, unpack the secrets. The archive brings `.env` too.

   ```sh
   tar --no-same-owner -xzf "$HOME/reimbear-secrets.tar.gz"
   infra/init-secrets.sh
   ```

   The backup is accepted only with the `secret_key` that the installation had when the backup was made.

3. Build the image and start the database alone. The restore comes before the first start of the application, because `migrate` would create tables.

   ```sh
   docker compose build
   docker compose up --detach --wait db
   ```

   If `db` is reported as unhealthy, see [When the first start fails](#when-the-first-start-fails).

4. Restore:

   ```sh
   BACKUP_IDENTITY_FILE="$HOME/reimbear-backup-key.txt" infra/restore.sh "$HOME/reimbear-backups/reimbear-2027-01-15.age"
   ```

   On a computer with Docker Desktop or Colima, the private key must be in a folder that is shared with Docker.

   The script needs room for a second copy of the backup in the folder `reimbear`, which it removes at the end.

   It first checks the backup against its `.mac` files, and there is no way to skip that check. Then it says when the backup was made. Read that date: an old backup is genuine too, and brings back the administrators and the passwords of its day. At the end, it says how many files the database names and the installation does not have. There should be none.

5. Delete the private key and the archive of the secrets from the server again:

   ```sh
   rm "$HOME/reimbear-backup-key.txt" "$HOME/reimbear-secrets.tar.gz"
   ```

6. Start everything. `migrate` brings the restored database to the version of the code.

   ```sh
   docker compose up --detach --wait
   ```

7. [Look at the list of the files](#look-at-the-list-of-the-files), then confirm it.

A changed backup, a wrong key, a damaged file or the files of another backup restore nothing: the database and the volume stay empty. If the restore of the database fails, the files that were restored before it are removed again. Try a restore from time to time, on another machine: it is the only proof that your backups work.

### When there is something already

If the script says that the database already has tables, or that the volume already holds files, Reimbear was started on this server before: by mistake, before the restore, or because this is the installation that you want to bring back to an earlier day. Nothing was changed.

What is there has to go first. If anyone has used it, make a [backup](#back-up) of it, under another name. Then check that the private key and the four files of the backup to restore are on this server: without them, nothing brings the data back. Only then remove what is there. **This command deletes the database, every receipt and the certificates of the installation, for good:**

```sh
docker compose down --volumes
```

It deletes neither the `secrets` folder nor `.env`. Go on with step 3 of [Restore](#restore).

### When a restore was interrupted

If you stop the script, or lose the connection to the server or to Docker, the script first ends what still runs in the containers. Then it looks at the database, and its last message says what is there:

- The database is still empty, and the volume was emptied again: run the same command again.
- The database was restored all the same: the database and all the files are there. Do not restore again, and go on with step 5.
- It is not known whether the database was restored: nothing was removed. Do not start Reimbear. When Docker and the database run again, run the same command again.

If the server stopped or the script was killed, there is no message, and the volume may hold only a part of the files. Do not start Reimbear. Start the database, then run the same command again, with the four files of the backup:

- If the database is empty, the script removes what the interrupted restore left, then restores everything from the beginning. It refuses the option `--without-files` in this state, because files may be missing or cut short.
- If the script says that the database already has tables, the interrupted restore had come to its end: the files are all restored before the database. Go on with step 5.

This holds as long as Reimbear was not started since. If it was started on an empty database after the interruption, and nobody has used it, remove its volumes with `docker compose down --volumes`, and start again with step 3.

### When the files are still there

If only the database was lost, for example with its volume, restore it alone and keep the files that are on the server. They may be newer than the backup. Follow the steps above, with this command in step 4. It needs `<name>.age` and `<name>.age.mac` only:

```sh
BACKUP_IDENTITY_FILE="$HOME/reimbear-backup-key.txt" infra/restore.sh --without-files "$HOME/reimbear-backups/reimbear-2027-01-15.age"
```

The files that came after the backup stay, but the restored database does not know them.

### Look at the list of the files

Every day, Reimbear puts aside the files that nobody owns, which a crash can leave behind, and removes them later. After a restore, such a file may be a receipt that the database has forgotten. So the script turns this clean-up off, until you have looked at the list:

```sh
docker compose exec app node dist/cli/check-files.js
```

- `missing` is a file that the database names and that is not there. The receipt shows in Reimbear and cannot be opened. If the file is in another backup, do not go on: restore that one instead.
- `orphan` is a file that the database does not name, with the day it was stored. If there are many, the database is older than the files: look for a more recent backup before you go on.

The files have no names here, only identifiers. They are encrypted, and what the database does not know cannot be read from the list.

When you have nothing better to restore, confirm the list. The files that nobody owns are then removed after 30 days, except those of the last day and those of a company that the database does not know, and the clean-up runs again:

```sh
docker compose exec app node dist/cli/check-files.js --confirm
```

## The bad days

### The disk is full

What happens depends on what finds no room first:

- **The files.** New receipts are refused, and the person reads that there is no room. Everything else goes on.
- **The database.** What still fits is saved, and what does not is refused. When there is no room for its log either, the database stops, starts again and again, and every page fails, although `/api/health` still answers `ok`. Its log then says `No space left on device`. It can also say that data is probably corrupted and that you will have to use the last backup: do not restore anything for that reason, and make room first.

What was saved stays. Once there is room, the database repairs itself and Reimbear goes on, without a command. Give it a minute.

See what takes the room:

```sh
df -h
docker system df
du -sh "$HOME/reimbear-backups"
```

| What | May it go? |
|---|---|
| Old backups on the server | Yes, once they are on another machine. Each one holds every file, so they are often the largest part. |
| What earlier builds and updates left | Yes: `docker builder prune` and `docker image prune`. The next build takes longer. Both concern everything that Docker runs on this server, and not only Reimbear. |
| A folder named `.reimbear-restore.` and some letters, in the folder `reimbear` | Yes, when no restore is running. It is a copy of a backup, which a restore that was killed left behind. |
| The logs of the containers | They stay below 50 MB for each container by themselves. |
| The volumes `reimbear_db_data` and `reimbear_files` | **Never.** They are the database and the receipts. |

**Never run `docker volume prune`, `docker system prune --volumes` or `docker compose down --volumes` to make room.** Each of them can delete the database and every receipt.

If there is nothing to delete, give the server a larger disk. `STORAGE_PER_COMPANY` keeps a company from filling it: leave room for the database, and for one backup while it is being written.

### The backup key is lost

You have the server, and not the private key in `reimbear-backup-key.txt`. Nothing is lost yet, but none of your backups can be opened any more, by anybody.

1. [Create a new key](#create-the-backup-key-once). The command there adds a second line `BACKUP_RECIPIENT` to `.env`. The last one counts, and you can delete the first.
2. [Back up](#back-up) at once, and [try to restore](#restore) this backup on another machine.
3. Delete the backups that nobody can open.

### The backup key has leaked

Whoever has the key and a backup reads the database: names, email addresses, expenses, comments, and the passwords in a form that takes long to guess. They do not read a receipt or an IBAN, which `secret_key` protects.

1. Create a new key as above. The backups made from now on do not open with the old one.
2. A backup that exists opens with the old key for ever. Delete those that you do not need, wherever they are, and keep the others where the finder of the key cannot reach them.
3. If a backup may have been taken too, personal data has leaked. In the European Union and in Switzerland, that can mean telling the authority, within 72 hours in the Union, and the people concerned.

### The secret key is lost

Look in your [copy of the `secrets` folder](#copy-the-secrets-folder) first. If there is none and the application still runs, **do not restart anything**: on a Linux server, the container still has the file that it was started with.

```sh
(umask 022 && docker compose exec --no-TTY app cat /run/secrets/secret_key >secrets/secret_key)
infra/init-secrets.sh
```

Check that the file is not empty, then copy the folder.

If the key is nowhere, a new one lets Reimbear start, and it does not bring back what the old one encrypted. The receipts, the IBANs, the files of the exports and the payments, the AI key and the single sign-on secrets are gone, the companies of this installation cannot store a new receipt, the activity log counts as changed, and the older backups are refused. What was typed is still in the database: amounts, dates, merchants, reports and decisions. To read it, reset the [second factor](#a-lost-second-factor) of an administrator and of an accountant. Then start again with a new installation, and ask people for the receipts that they still have.

### The secret key has leaked

The key alone opens nothing: it needs the database and the files, or a backup with its key. With them, it opens everything, and whoever has it can make a backup or an activity log that looks like yours.

Reimbear cannot replace the key of an installation that holds data. So find out how it leaked:

- **From a copy of the folder,** for example an archive in the wrong place. The other secrets in it leaked too: replace them as below, delete the copy, and look closely at who can reach the server, the backups and the backup key. As long as all three are out of reach, the key opens nothing.
- **From the server itself.** Whoever was there had the data as well. Treat all of it as known to them: set up a new installation on a new server, tell your bank and your people that the IBANs are known, and see the last step of [The backup key has leaked](#the-backup-key-has-leaked).

To replace the other secrets:

1. Create a new password at your mail server, a new AI key at Anthropic if `reading_api_key` is there, and a new key at Geoapify if `maps_api_key` is there. Revoke the old ones, then write the new ones in their files.
2. Remove the addresses of the three roles, and let the script make new ones. `migrate` gives the new passwords to the database.

   ```sh
   rm secrets/database_url secrets/auth_database_url secrets/jobs_database_url
   infra/init-secrets.sh
   docker compose up --detach --force-recreate --wait
   ```

3. Leave `postgres_password`, `owner_password` and `owner_database_url` as they are. They open the database from inside its own network only, which nothing but Reimbear can enter.
4. [Copy the folder](#copy-the-secrets-folder) again.

### The server is dead

You need the last backup, the backup key and the copy of the secrets. They are all elsewhere, if you followed this guide.

1. If the old server can still start, stop Reimbear on it: `docker compose down`. Two installations would both send reminders, and people would type into the wrong one.
2. [Restore](#restore) on the new server. What people entered since the last backup is lost: ask them to enter it again.
3. Point the name to the new server, with the A and AAAA records at your DNS provider. Do it before step 6 of the restore: the proxy asks Let's Encrypt for a certificate at its first start, which works only once the name leads to this server and ports 80 and 443 are open. Until the old record has expired everywhere, some people still reach nothing.
4. Add the [scheduled backup](#back-up) again: a crontab is in no backup.
5. If your mail server or your identity provider accepts certain addresses only, give them the address of the new server.

With the same name, nothing in `.env` changes, unless the new server differs from the old one:

| What differs | Change in `.env` |
|---|---|
| The name | `SITE_ADDRESS` and `PUBLIC_URL`. Then give your identity provider the new addresses that the page "Single sign-on" shows. The links in older emails no longer work. |
| The ports are taken | `HTTP_PORT`, `HTTPS_PORT`, and the port in `PUBLIC_URL` |
| `docker compose up` says that a pool overlaps with another one | `EDGE_PREFIX`: another range, such as `10.213.90`. If you wrote `TRUSTED_PROXIES`, change it in the same way |
| Docker says `Cannot read IPv6 setup for bridge` | `EDGE_IPV6=false`: see [IPv6](#ipv6) |
| Less or more memory | `APP_MEMORY`, `DB_MEMORY` |

`SECRETS_DIR` is relative to the folder, so it stays as it is unless you moved the secrets.

## Remove Reimbear

If people have used it, first [back up](#back-up), and keep the backup with its private key and your [copy of the secrets](#copy-the-secrets-folder), each in its own place. The law asks for receipts for years, and nothing else brings them back.

In the folder `reimbear`, this command removes the containers, their networks and the images that were built. **It deletes the database, every receipt, the settings and the secrets, for good:**

```sh
docker compose down --volumes --rmi local && cd .. && rm -rf reimbear
```

Then remove the line of the backup from your crontab, with `crontab -e`, if you added one.

## The activity log

Reimbear records who did what, and when: repeated failed sign-ins, members, roles, settings, bank accounts, decisions on expenses, exports and payments. Administrators and accountants read it under **Activity**, where **Check the log** looks for events that were changed, added, moved, or removed from the middle. Each event is tied to the one before it with a key derived from `secret_key`.

The activity log detects a change made in the database by someone who does not hold the secret key: an event that was changed, added, moved, or removed from the middle of the log. It does not detect the removal of the most recent events, however many, up to the whole log: what remains is a shorter log that still verifies, an emptied log verifies like the log of a company that has done nothing yet, and nothing outside the database records how long the log was. Someone who holds both the secret key and write access to the database can rewrite the whole log.

If the check finds a change, keep a copy of the database as it is, and compare it with a backup. If it finds none, that does not prove that the most recent events are still there.

## Personal data

What Reimbear keeps about people, how each person takes a copy of it, and how a company erases it once its period for keeping receipts is over, is in [Personal data](personal-data.md). An administrator can also download the data of someone who has left, when that person asks for it. Backups hold what was erased since: keep them no longer than you need.

## Secrets

The secrets are files in the `secrets` folder, beside `compose.yaml`. Each container gets only the ones it needs, as read-only files. None is in `.env`, in an environment variable or in the image.

| File | What it is |
|---|---|
| `secret_key` | The key that protects the encrypted data in the database: receipts, IBANs, API keys and single sign-on secrets. It also authenticates the backups. |
| `setup_token` | The token that is asked for once, when the first company is created. |
| `postgres_password` | The password of the PostgreSQL superuser, which makes the backups and restores them. Only the database container gets it. |
| `owner_password` | The password of the role `reimbear_owner`, which owns the database and is not a superuser. The database container creates the role with it, once. |
| `owner_database_url` | The address of the database for `reimbear_owner`, with the same password. Only `migrate` gets it: the application never does. |
| `database_url` | The same for `reimbear_app`, the role that works with the expenses and the settings of one company at a time. |
| `auth_database_url` | The same for `reimbear_auth`, the role that works with people, their sessions and their companies. |
| `jobs_database_url` | The same for `reimbear_jobs`, the role that runs the queue of background jobs. |
| `smtp_url` | The address of your mail server, with its password. You write it yourself, or the installer does. |
| `reading_api_key` | The key that receipts are read with, for every company of the installation. It is there only if you [gave one](#several-companies), and you write it yourself. |
| `maps_api_key` | The same for the key that addresses are found and distances measured with. |

When a file is missing, the stack does not start. If the containers do not exist yet, the message names the file and the command that creates it, `infra/init-secrets.sh`. If they exist, or if the file is `reading_api_key` or `maps_api_key`, only an error of Docker appears, with the path of the file in it: the file is what is missing, and the table below says what to do.

**Before you run `infra/init-secrets.sh`, bring back `secret_key`, `owner_database_url` and `postgres_password` if one of them is missing.** The script creates each of them that is not there, and a new one in their place is of no use: it hides that the right one is still to be found.

| Missing file | On an installation that already holds data |
|---|---|
| `secret_key` | Bring it back from your copy. A new key does not read what the old one encrypted. |
| `owner_database_url`, `postgres_password` | Bring it back from your copy. A new password does not open the existing database. |
| `owner_password` | Run `infra/init-secrets.sh`: it takes the password from `owner_database_url`. |
| `database_url`, `auth_database_url`, `jobs_database_url` | Run `infra/init-secrets.sh`, which makes a new password. `migrate` gives it to the database at the next start. |
| `setup_token` | Run `infra/init-secrets.sh`. It is of no use once the first company exists. |
| `smtp_url` | Run `infra/init-secrets.sh`, then write the address of your mail server in it again, as in [Email](#email). |
| `reading_api_key`, `maps_api_key` | Write the key in it again, as in [Several companies](#several-companies). The script does not create it. |

After that, start everything again, so that each container reads its files:

```sh
docker compose up --detach --force-recreate --wait
```

On a new installation, `infra/init-secrets.sh` creates every file that Reimbear needs.

`owner_password` and `owner_database_url` hold the same password. If the two files disagree, the script stops and says what to do.

### What protects the files

The folder protects the files, not the files themselves. Only the owner of the folder can enter it. The files inside can be read by every user, on purpose: each container reads them as a user of its own, which is not their owner, and Docker Compose mounts the files as they are: it cannot give them to that user.

So a secret file is safe while it is in that folder, and only there. A copy outside it keeps its permissions: every user of the machine that the copy is on can read it.

- Keep the folder closed. `infra/init-secrets.sh` closes it on every run and warns when it found it open. It then refuses to go on if a secret file is a link, a folder or the file of another user: someone may have put it there while the folder was open. `infra/hardening.sh` fails while the group or other users can enter it.
- Never copy a single file out of the folder. If you must, protect the copy at once with `chmod 600`.
- Copy the folder as a whole, as described below.

### Copy the secrets folder

Make one archive of the folder, which only you can read. It also takes your settings, `.env`, and `compose.override.yaml` if you made one: no backup holds them, and a restore needs them.

```sh
(umask 077 && tar -czf "$HOME/reimbear-secrets.tar.gz" secrets .env $(ls compose.override.yaml 2>/dev/null))
```

Do it again after each change of a secret or a setting. The archive is not encrypted: whoever can read it has every secret. Move it off the server to a place that encrypts what it holds, for example a password manager or an encrypted disk, then delete it from the server.

To put everything back, on a new server or after a loss, unpack the archive in the Reimbear folder and run the script that created the secrets:

```sh
tar --no-same-owner -xzf "$HOME/reimbear-secrets.tar.gz"
infra/init-secrets.sh
```

This replaces the `.env` that is there. The script changes no secret that is there. It closes the folder and makes the files of the [table above](#secrets) readable by the containers again, whatever the copy did to their permissions.

### Keep the secret key apart from the backups

Keep a [copy of the `secrets` folder](#copy-the-secrets-folder) outside the server, and keep it in a different place from the backups and from the backup key.

- **You need the copy.** Encrypted data can only be read with `secret_key`. If the server is lost and the key with it, the receipts and IBANs in your backups are lost too, for good: nobody can recover them, not even the Reimbear project. The backups themselves are then refused, because `secret_key` is what proves that they are yours.
- **It must not sit with the backups.** A backup is protected twice: the file is encrypted with age, and the sensitive data inside it with `secret_key`. Someone who gets hold of a backup, and even of the backup key, still cannot read a receipt or an IBAN. That second protection is gone if `secret_key` is stored beside the backups.

## Hardening

The stack ships with these protections. Nothing has to be switched on.

- **One way in.** Only the proxy publishes ports. The database is on a network of its own with the application and the migrations: it has no route to the internet and cannot be reached from the server itself, let alone from outside.
- **An application with few rights.** The application connects to the database with roles that own none of the business tables and are not superusers. The migrations run in a container of their own, which exits when they are done, and only that container has the password of the owner.
- **Locked-down containers.** Every container has a root file system that cannot be written, no Linux capability, no way to gain privileges, a memory limit and a process limit, and a user that is not root. None can reach the Docker socket.
- **Files opened apart.** A file that someone sends is opened only in the container `preview`, which has no network, no secret and no data. It can use up to 1.5 GB of memory while it draws a very large picture. If the server has no memory left, the drawing of that file is stopped first, and the rest goes on.
- **Secrets as files.** No secret is in an environment variable, in the image or in the output of `docker inspect`. The files are in a folder that only its owner can enter.
- **Fixed versions.** Every image is pinned by its digest, and every dependency by the lockfile. The Reimbear image holds the dependencies that the application runs with and no Node.js package manager. It is scanned for known flaws each time the code changes.
- **A strict proxy.** HTTPS only, HSTS, a limit on request bodies, and forwarding headers that a client cannot forge: the application believes the proxy only.
- **Encrypted and authenticated backups.** The server itself cannot decrypt them, and restores none that it did not make or that was changed since.
- **Bounded logs.** Each container keeps at most 50 MB of logs.

To check them on your own installation while it runs:

```sh
infra/hardening.sh
```

Give it a backup too, and it checks that the backup is encrypted and that the names of your companies cannot be read in it:

```sh
infra/hardening.sh "$HOME/reimbear-backups/reimbear-2027-01-15.age"
```

The script prints one line for each check and fails if one does not hold. It changes nothing. A check that cannot be made on your machine says `not checked`: that the database cannot reach the internet, for example, proves nothing on a server that has no internet access at all.

### The limit of this protection

Whoever controls the server and holds the secret key can read the data. That means the administrators of the server, anyone who may run `docker` on it, and your hosting provider.

The protections above limit what an attacker gains from a flaw in one container, and encryption protects a stolen database, disk or backup. Neither protects against someone who has taken over the server itself.

To report a security problem, see the [security policy](../SECURITY.md).
