<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-horizontal-dark.svg">
    <img src="brand/logo/logo-horizontal.svg" alt="Reimbear" width="340">
  </picture>
</p>

<p align="center">
  <strong>Open source expense management for companies anywhere in the world, on your own server or <a href="https://reimbear.com/#prices">hosted by us</a>.</strong>
</p>

<p align="center">
  <a href="https://reimbear.com">Website</a> ·
  <a href="#install-it">Installation</a> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="https://github.com/Kantw00/Reimbear/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/Kantw00/Reimbear/actions/workflows/ci.yml/badge.svg?branch=main" alt="The checks of the main branch"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kantw00/Reimbear" alt="Licence: AGPL-3.0"></a>
</p>

<p align="center">
  <img src="docs/images/expense.png" width="830" alt="A new expense in Reimbear. On the left, the photo of a restaurant receipt from Hamburg. On the right, the fields that were read on it: the merchant, the date, the country, EUR 65.40, the VAT at 7% and at 19%, and the category Meals.">
</p>

An employee photographs a receipt, a manager approves the expense, and accounting exports the entries and prepares the payment: a file for the bank, or a list to pay from. On a server with Docker, two commands [install it](#install-it).

> [!IMPORTANT]
> **This is the first version.** Try it beside your present way of working for one month, and have an accountant check your settings before you rely on it. For the European Union and Switzerland, the VAT rates were read in official sources, and the mileage rates and the other rules in public sources, not all of them official. No accountant has confirmed any of them yet. In every other country, your company enters its own.

## The way of a receipt

1. **Photograph.** Take a photo, or add a PDF or a screenshot, from any country, in any language and currency. An AI reads it and fills in the fields. That needs [a key of your company](docs/self-hosting.md#receipt-reading); without one, people type them. For a trip by car, one chooses two addresses, and [the distance comes by itself](docs/self-hosting.md#the-distance-of-trips), in kilometres or in miles. It is paid at the rate of the company, or in the European Union and Switzerland at the official rate or scale of the country, where there is one and the company keeps its accounts in the currency of that country.
2. **Check.** The person compares the fields with the receipt and can change each one. What was hard to read waits for their answer. If the company has an [expense policy](docs/user-guide.md#before-you-buy-the-expense-policy), what a night, a meal or a flight may cost stands beside the expense, and whoever is above it is asked why. An expense goes alone, or with others in a report.
3. **Approve.** The manager sees the receipt, what was changed by hand, and by how much an expense is above a limit, with the reason that the person gave. Rules for limits, missing receipts, delays and duplicates inform, warn or block, as the company chooses. A substitute takes over during absences, and a second person can approve above an amount. Nobody approves their own expenses.
4. **Review.** Accounting checks the account and the tax of each line, and corrects them in the table.
5. **Export.** The entries leave as CSV, or as FEC for a company in France that keeps its accounts in euros, with the receipts in a ZIP if you want them.
6. **Pay back.** For a company in the European Union or Switzerland, Reimbear prepares the file for the bank: SEPA in euros, or the Swiss standard in francs. Everywhere else, in every other currency, and for an account that the file does not reach, it is a list to pay from: you type these payments in your e-banking. Reimbear never holds or moves money.

**What the manager sees.** The amount is not the one on the receipt, and Reimbear says so.

<p align="center">
  <img src="docs/images/approval.png" width="700" alt="An expense that waits for approval, beside its receipt. The amount paid is EUR 53.00 and is marked “Changed by hand”, with the EUR 48.15 that were read on the receipt. Below are the buttons “Approve expense”, “Ask for a correction” and “Refuse”.">
</p>

**What accounting sees.** One line for each expense, with its account and its VAT.

<p align="center">
  <img src="docs/images/review.png" width="830" alt="The review by accounting: a table of five expenses of three people, with the date, the account, the VAT rate, the VAT and the amount in euros. A report from Copenhagen is selected. Its hotel is marked “Above the limit”.">
</p>

**What each person sees.** Where every expense is, and how much money comes back.

<p align="center">
  <img src="docs/images/my-expenses.png" width="830" alt="The list “My expenses”, with one line for each expense: two that wait for the person, two that are not sent yet, and four on their way, from “Sent” to “Reimbursed”. In the middle stands “You get back EUR 251.21”.">
</p>

**A trip by car.** Two addresses, and the distance comes by itself. It can be changed, and whoever approves then sees both.

<p align="center">
  <img src="docs/images/trip.png" width="830" alt="A trip by car in Reimbear, from the town hall of Hamburg to that of Lübeck, there and back. The distance, 135.2 km, was measured by the usual road. Beside the form stands what the trip pays, at the rate of the country.">
</p>

**The same on a phone,** in its browser.

<p align="center">
  <img src="docs/images/phone-expense.png" width="280" alt="The new expense on a phone: the receipt above, and the fields that were read below it.">
  &nbsp;&nbsp;
  <img src="docs/images/phone-my-expenses.png" width="280" alt="The list “My expenses” on a phone, with the amount that the person gets back.">
</p>

The people, the shops and the amounts on these pictures are invented. The [user guide](docs/user-guide.md) goes through every step, for employees, managers, accountants and administrators.

## For your company

- **On your own server.** Your receipts and your database stay there, with encrypted backups. [What leaves it](#where-the-data-goes) is a short list.
- **Free on your own server,** for any number of users. If you want receipts read, you pay the AI provider directly: about $1 for 1,000 receipts. Every feature is open source, and the version that we host has the same ones, for [a yearly price per company and per user](https://reimbear.com).
- **Any country.** A company chooses its country, its currency and its time zone, and counts in kilometres or in miles. For the European Union and Switzerland, Reimbear brings the VAT rates of the 28 countries, the mileage rates where a country publishes one in the currency of the company, and how long receipts are kept. Everywhere else, your company enters [its own](docs/self-hosting.md#in-every-other-country): a mileage rate, how long it keeps receipts and, if it gets tax back, its tax rates. Until it enters tax rates, taxes stay in the cost as the receipt prints them. We host for companies in the European Union and Switzerland; on your own server, it runs wherever you are.
- **An expense policy on one page.** Before a trip, people type a city and read what a night and the meals may cost, in which class to travel and how early to book. A company starts from an example, pastes its own list of hotels from a spreadsheet, and can make [exceptions for a team](docs/user-guide.md#exceptions-for-a-team). A limit says what is usual: above it, people explain, unless the company chose to block.
- **Four languages:** English, French, German and Italian.
- **Sign-in** with a password and a second factor, or with [single sign-on](docs/self-hosting.md#single-sign-on) (SAML and OpenID Connect), without a surcharge.
- **Teams and roles:** employee, manager, accountant and administrator. Someone who is invited into a team with a manager has the right approver from the first day.
- **Personal data.** Each person downloads what Reimbear knows of them. [Once the period for keeping receipts is over](docs/personal-data.md#how-long-receipts-are-kept), an administrator erases the receipts and the texts. Names, email addresses and amounts stay.
- **An activity log** that detects most changes made from outside. The guide says [what it does not detect](docs/self-hosting.md#the-activity-log).
- **Your own look:** name, logo and colours, on the sign-in page and in the app.

### What it does not do yet

- A PDF of a report
- Receipts stored on S3: they are on the disk of the server
- An app of its own for Android and iOS: on a phone, Reimbear runs in the browser
- Connectors to accounting software: the entries go there as a file
- Company cards: Reimbear pays back what people spent themselves
- Daily allowances for meals and nights: Reimbear pays back what was spent, and trips with one's own vehicle
- Tax rates, mileage rates and periods for countries outside the European Union and Switzerland: your company enters its own
- Claim back several taxes on one price, as in Canada or India: each is kept by name and amount, and is part of the cost
- A tax return
- The look of the company in emails
- Replace the paper: Reimbear keeps the original file, but does not claim that it counts as evidence. Keep the paper receipts

## Install it

On a Linux server with Docker, two commands install Reimbear:

```sh
git clone https://github.com/Kantw00/Reimbear.git reimbear
reimbear/infra/install.sh
```

The installer checks the machine, then asks for three things: the address of Reimbear, the sender of the emails, and your mail server, which can also wait. The first time takes several minutes, because the image is built on your server. At the end you get the address to open, and the token that creates your company.

You need:

- 2 GB of memory, and about 5 GB of free disk space besides your data;
- Docker Engine 28.0 or later with Compose, Git and Bash;
- a name that points to the server, such as `expenses.example.com`, with ports 80 and 443 open;
- a mail server, for the invitations.

**To try it on your own computer,** Docker Desktop or Colima is enough. Run the same two commands and answer `localhost` when the installer asks for the address. Your browser then warns about the certificate, because no public authority signs one for `localhost`. If ports 80 and 443 are taken, [choose others](docs/self-hosting.md#on-your-own-computer).

The [self-hosting guide](docs/self-hosting.md) goes on from there: the first company, teams, single sign-on, your own proxy, backups, updates, and what protects the installation.

## Where the data goes

To your server. From there, Reimbear connects to:

- your mail server, for the emails;
- the European Central Bank and the European Commission, for the exchange rates;
- Let's Encrypt, for the certificate;
- your identity provider, if you use one with OpenID Connect;
- Anthropic, an American company that stores data in the United States, if you add a key to have receipts read. It gets the image of the receipt, without the metadata of the photo, and [nothing else about the person or the company](docs/self-hosting.md#receipt-reading);
- Geoapify, a company in Cyprus with servers in the European Union, if you add a key to have the distance of trips measured. It gets the addresses, and [no name](docs/self-hosting.md#the-distance-of-trips).

It sends nothing to the Reimbear project.

## For developers

One TypeScript codebase in a pnpm workspace. Docker Compose runs it as a proxy (Caddy), the application, a closed container that opens the files people send, and PostgreSQL.

| Where | What |
|---|---|
| `apps/api` | The server: Fastify, an API described with OpenAPI, background jobs in PostgreSQL |
| `apps/web` | The web app: React, built with Vite |
| `packages` | The rules: amounts and approvals, countries, accounting exports, payment files, receipt reading, distances, theme |
| `infra` | The image, the installer, backups, and the checks of the installation |
| `e2e` | The browser tests, and the script that takes the pictures of this page |

- **Run it from source:** [Running Reimbear from source](docs/development.md) needs Node.js, pnpm and Docker.
- **Tests:** beside the code of each package, or in its `test` folder. `pnpm test` runs them, and `pnpm e2e` runs those in a browser.
- **Design:** the [v1 specification](docs/specs/2026-12-25-reimbear-v1-design.md) has the full scope, the architecture and the milestones.
- **Contribute:** ideas and feedback are welcome in the [issues](https://github.com/Kantw00/Reimbear/issues). We are not accepting code yet: the contribution terms still have to be settled.

## Security

Please report a security problem privately, as the [security policy](SECURITY.md) says, and not in an issue. Nobody outside the project has audited Reimbear yet. The guide describes [what protects an installation](docs/self-hosting.md#hardening), and the limit of it.

## Licence

Copyright (C) 2026 the Reimbear authors, who hold the rights to the code, the name, the logo and the bear.

- The code is under the [GNU Affero General Public License v3.0](LICENSE).
- The name, the logo and the bear fall under the [trademark policy](TRADEMARK.md). The files of the logo, in [`brand/logo/`](brand/logo/), are not under the AGPL-3.0. The code that draws the bear in the app is, and the bear that it draws stays a mark.
- The software by others that Reimbear holds keeps its own licences. The build writes those of its packages, the font, the image libraries, the list of cities, age and Node.js in `THIRD-PARTY-NOTICES.txt`, which is in the image, in the app and with each release. The system packages of Alpine Linux in the image keep theirs too: `apk list --installed` names them there.
- The list of cities comes from [GeoNames](https://www.geonames.org/), under the [Creative Commons Attribution 4.0 licence](https://creativecommons.org/licenses/by/4.0/), and was changed for Reimbear. The codes of airports come from [OurAirports](https://ourairports.com/data/), in the public domain.
