<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logo-horizontal-dark.svg">
    <img src="brand/logo/logo-horizontal.svg" alt="Reimbear" width="340">
  </picture>
</p>

<h1 align="center">From the receipt to the bank</h1>

<p align="center">
  Reimbear is the open source alternative to Expensify.<br>
  Your people photograph a receipt, AI fills in the fields, and a manager approves.<br>
  Accounting exports the entries and pays everybody back.
</p>

<table align="center">
  <tr>
    <td align="center" valign="top" width="33%">
      <strong><a href="https://demo.reimbear.com/demo">Open the live demo</a></strong><br>
      No account needed: one click, and you are in an invented company
    </td>
    <td align="center" valign="top" width="33%">
      <strong><a href="#install-it">Install it</a></strong><br>
      Two commands on your own server, wherever your company is
    </td>
    <td align="center" valign="top" width="33%">
      <strong><a href="https://reimbear.com/#prices">Have it hosted</a></strong><br>
      By us, for companies in the European Union and Switzerland
    </td>
  </tr>
</table>

<p align="center">
  <strong>Free on your own server. There is no paid edition, no limit on users and no telemetry.</strong>
</p>

<p align="center">
  <a href="https://github.com/Kantw00/Reimbear/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/Kantw00/Reimbear/actions/workflows/ci.yml/badge.svg?branch=main" alt="The checks of the main branch"></a>
  <a href="https://github.com/Kantw00/Reimbear/releases/latest"><img src="https://img.shields.io/github/v/release/Kantw00/Reimbear" alt="The latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kantw00/Reimbear" alt="Licence: AGPL-3.0"></a>
</p>

<p align="center">
  <img src="docs/images/expense.png" width="830" alt="A new expense in Reimbear. On the left, the photo of a restaurant receipt from Hamburg. On the right, the fields that were read on it: the merchant, the date, the country, EUR 65.40, the VAT at 7% and at 19%, and the category Meals.">
</p>

<p align="center">
  <a href="#see-it-now">Demo</a> ·
  <a href="#people-know-the-limit-before-they-buy">How it works</a> ·
  <a href="#at-home-in-any-country">Countries</a> ·
  <a href="#what-it-costs">Price</a> ·
  <a href="#install-it">Installation</a> ·
  <a href="#where-the-data-goes">Your data</a> ·
  <a href="#care-that-you-can-check">Quality</a> ·
  <a href="#guides">Guides</a> ·
  <a href="#security">Security</a> ·
  <a href="#for-developers">Development</a> ·
  <a href="#licence-and-trademark">Licence</a>
</p>

## See it now

**[demo.reimbear.com/demo](https://demo.reimbear.com/demo)** opens an invented company with ten weeks of expenses. Choose one of its four people, and one click signs you in:

| Enter as | And do this |
|---|---|
| Luca, employee | Look up what a night in Zurich may cost, then find your own hotel above it |
| Mia, manager | Decide on that hotel. Luca says why it cost more |
| Nora, accountant | Review the VAT, find the duplicate and confirm a new bank account |
| Elena, administrator | Change an amount in the expense policy, and choose the colours of the company |

Everything goes back to its place each night, so press whatever you like.

## What changes on Monday

| Today | With Reimbear |
|---|---|
| Photos of receipts arrive in a chat, and somebody types them into a spreadsheet | Whoever paid takes the photo, AI fills in the fields, and that person checks them |
| "Was that hotel too expensive?" comes up after the trip | Everybody reads what a night and the meals may cost before they book |
| The manager says yes in a message that nobody finds again | The decision stays with the expense, and the activity log says who took it and when |
| Somebody types one bank transfer after another | Each person gets one payment, in a file for your bank or on a list to pay from |
| "When do I get my money back?" | Everybody sees who has their expense now, and how much comes back |

## People know the limit before they buy

Your whole expense policy is one page that people open before the trip, instead of a PDF that they find after it. They type a city and read what a hotel night and the meals may cost there, in which class to travel, and how early to book.

<p align="center">
  <img src="docs/images/policy.png" width="830" alt="The page “Expense policy” as an employee sees it. Tokyo is chosen under “Where are you going?”, and a slip says what may be spent there: EUR 180 for a night in a hotel and EUR 75 for the meals of a day. The flight is in premium economy and booked 30 days before, and the slip names the last day for it.">
</p>

You choose how firm each limit on an amount is:

| The limit | What happens above it |
|---|---|
| **Informs** | The person reads that they are above it, and sends the expense |
| **Warns** | The person is asked why, and whoever approves reads the answer, or that there is none |
| **Blocks** | The expense cannot be sent, and Reimbear names whom to talk to |

Start from an example, change the amounts, and paste your list of hotels from a spreadsheet. A team that travels to dearer places gets [amounts of its own](docs/user-guide.md#exceptions-for-a-team).

## The receipt fills in the form

A photo, a PDF or a screenshot, in any language and any currency: AI reads the merchant, the date, the amount and the taxes. What was hard to read waits for an answer, and the person has the last word.

Something bought online works the same way, from the invoice or from a screenshot of the order. An amount in another currency is converted at an official rate, and Reimbear names who published it.

On a phone, Reimbear takes the photo in the browser. Put it on the home screen, and it has an icon of its own.

<p align="center">
  <img src="docs/images/phone-expense.png" width="280" alt="The new expense on a phone: the receipt above, and the fields that were read below it.">
  &nbsp;&nbsp;
  <img src="docs/images/phone-my-expenses.png" width="280" alt="The list “My expenses” on a phone, with the amount that the person gets back.">
</p>

## Two addresses make a trip

Choose where the trip by car started and where it ended. The distance comes by itself, in kilometres or in miles, and so does the amount. Somebody took another way? They change the distance, and whoever approves sees both.

<p align="center">
  <img src="docs/images/trip.png" width="700" alt="A trip by car in Reimbear, from the town hall of Hamburg to that of Lübeck, there and back. The distance, 135.2 km, was measured by the usual road. Beside the form stands what the trip pays, at the rate of the country.">
</p>

## Managers see what matters

What has no mark can be ticked and approved together. What needs a look stands apart and says why: changed by hand, hard to read, above a limit, a limit that could not be checked, receipt missing, maybe twice. Here, somebody entered EUR 53.00, and the receipt says EUR 48.15.

<p align="center">
  <img src="docs/images/approval.png" width="640" alt="An expense that waits for approval, beside its receipt. The amount paid is EUR 53.00 and is marked “Changed by hand”, with the EUR 48.15 that were read on the receipt. Below are the buttons “Approve expense”, “Ask for a correction” and “Refuse”.">
</p>

Above a limit, whoever approves does no sums. The page says what was paid, what the limit is, the difference in money and in percent, and the reason in the words of the person.

<p align="center">
  <img src="docs/images/policy-approval.png" width="640" alt="A hotel in Lisbon that waits for approval, beside its receipt. A slip says “EUR 72.00 above the limit (20%)”: EUR 432.00 were paid for 3 nights, and the limit for them is EUR 360.00. Below stands the reason that the employee gave.">
</p>

Nobody approves their own expenses. A substitute takes over during absences, and above an amount that you set, a second person approves too.

## Accounting works in one table

Each expense is one line with its account and its VAT, and accounting corrects both in place.

<p align="center">
  <img src="docs/images/review.png" width="830" alt="The review by accounting: a table of five expenses of three people, with the date, the account, the VAT rate, the VAT and the amount in euros. A report from Copenhagen is selected. Its hotel is marked “Above the limit”.">
</p>

- **Export.** The entries leave as CSV, with the columns, dates and decimals that your software imports, or as FEC for a company in France that keeps its accounts in euros. The receipts come along as a ZIP if you want them.
- **Pay.** Each person gets one payment for everything that is owed to them. For a company in the European Union or Switzerland, Reimbear writes the file that the bank imports (`pain.001`): SEPA in euros, or the Swiss standard in francs. For every other country and currency, it writes a list to pay from. The money goes from your bank to your people, and never through Reimbear.
- **Stay safe.** A new bank account is paid only after a second person has confirmed it. That is your guard against a false email about "my new account".

## Everybody knows where their money is

Who has the expense now, what is still missing, and how much comes back. Nobody has to ask accounting.

<p align="center">
  <img src="docs/images/my-expenses.png" width="830" alt="The list “My expenses”, with one line for each expense: two that wait for the person, two that are not sent yet, and four on their way, from “Sent” to “Reimbursed”. In the middle stands “You get back EUR 251.21”.">
</p>

<p align="center">
  <strong><a href="https://demo.reimbear.com/demo">Try it yourself in the live demo</a></strong>, as the employee, the manager, the accountant or the administrator.
</p>

## At home in any country

Choose your country, your currency and your time zone, and count in kilometres or in miles. Each person uses Reimbear in English, French, German or Italian. Your name, your logo and your colours stand on the sign-in page and in the app.

| | European Union and Switzerland | Every other country |
|---|---|---|
| **Taxes** | The VAT rates of all 28 countries are built in, each with its source | As the receipt prints them, or [at the rates that your company enters](docs/user-guide.md#taxes-outside-the-european-union-and-switzerland) |
| **Trips by car** | The official rate, where the country publishes one and you keep your accounts in the currency of that country. Else your own | Your own rate, by the kilometre or by the mile |
| **Exchange rates** | From the European Central Bank and the European Commission | The same |
| **Payment** | A file for the bank in euros or Swiss francs, else a list | A list, with the account numbers that people use there |

## What it costs

| | On your own server | Hosted by us |
|---|---|---|
| **Price** | Free, for any number of users | 36 per user and 240 per company each year, in euros or Swiss francs, without VAT |
| **A company with 30 users** | 0 | 1,320 a year |
| **Features** | Every one, single sign-on included | The same |
| **Receipt reading** | About one US dollar for 1,000 receipts, paid to the AI provider with [a key of your company](docs/self-hosting.md#receipt-reading), up to a monthly ceiling that you set | Included, by the same AI provider |
| **Updates and backups** | You run them, with the commands in the guide | Included, with encrypted backups every day |
| **Where it runs** | Wherever you are | In Switzerland or the European Union, for companies there |
| **Next step** | [Install it](#install-it) | [Calculate your price](https://reimbear.com/#prices) |

On your own server, the distance of trips takes [a key from Geoapify](docs/self-hosting.md#the-distance-of-trips), whose free plan covers about 230 trips a day. If you leave our hosting, you take all your data with you, and the same software runs on a server of yours.

## Install it

On a Linux server with Docker:

```sh
git clone https://github.com/Kantw00/Reimbear.git reimbear
reimbear/infra/install.sh
```

The installer checks the machine and asks for the address of Reimbear, the sender of the emails and your mail server. It builds the image on your server, which takes several minutes the first time, and ends with the address to open and the token that creates your company. Run it again at any time: it goes on where it stopped and never changes a secret that exists.

You need:

- 2 GB of memory, and about 5 GB of free disk space besides your data;
- Docker Engine 28.0 or later with Compose and Buildx, Git and Bash;
- a name that points to the server, such as `expenses.example.com`, with ports 80 and 443 open;
- a mail server, for the invitations.

**On your own computer,** Docker Desktop or Colima is enough: answer `localhost` when the installer asks for the address. The guide explains [the certificate of `localhost` and other ports](docs/self-hosting.md#on-your-own-computer).

**Afterwards,** the guide takes an administrator through [the first hour](docs/user-guide.md#the-first-hour-in-twelve-steps), and every [update](docs/self-hosting.md#updates) brings your data along, from any earlier version.

**Would you rather not run a server?** [We host it for you](https://reimbear.com/#prices), with the same features.

## Your server, your data

- **Encrypted.** Receipts and bank accounts are stored encrypted. Backups are too, and the server cannot open them: only your private key can, and it stays somewhere else.
- **Signed in with care.** A password always comes with a second factor. Or people use the account that they have at work: [single sign-on](docs/self-hosting.md#single-sign-on) with SAML and OpenID Connect, for Microsoft Entra ID, Google Workspace, Okta, Keycloak and others, without a surcharge.
- **A log that notices.** Each event is tied to the one before it with a key. When somebody without that key changes, adds or moves an event in the database, [the check shows it](docs/self-hosting.md#the-activity-log).
- **Files opened apart.** What people send is opened in a container without network, secrets or data.
- **Personal data within reach.** Each person downloads what Reimbear knows of them, and an administrator [erases old receipts](docs/personal-data.md#how-long-receipts-are-kept) once the period for keeping them is over.

### Where the data goes

To your server, and nothing goes to the Reimbear project. Once installed, Reimbear connects to a short list:

| To | For | What it gets |
|---|---|---|
| Your mail server | Invitations and notices | The emails |
| European Central Bank, European Commission | Exchange rates | A request for the rates, and nothing about your company |
| Let's Encrypt | The certificate | The name of your server |
| Your identity provider, if you use OpenID Connect | Single sign-on | The sign-in |
| Anthropic, an American company that stores data in the United States, if you add a key | Reading receipts | The image of the receipt, without the metadata of the photo, and [nothing else about the person or the company](docs/self-hosting.md#receipt-reading) |
| Geoapify, a company in Cyprus with servers in the European Union, if you add a key | The distance of trips | The addresses, the language, the country of the company and the kind of vehicle, and [no name](docs/self-hosting.md#the-distance-of-trips) |

## Care that you can check

Software that works with money should show its own work. Every change goes through these checks [in public](https://github.com/Kantw00/Reimbear/actions/workflows/ci.yml). A release is published only from a commit that passed them all, and it comes signed:

| What is checked | How |
|---|---|
| **More than 7,000 automated tests** | From the rounding of a cent to the built app in a real browser. Those of the server run on a real PostgreSQL |
| **Seven countries, from the set-up to "paid"** | Invented companies in London, Los Angeles, Montreal, São Paulo, Nairobi, Kuwait and Tokyo go the whole way |
| **Updates that lose nothing** | Companies as version 1.0.0 left them are brought to the code of today, and their answers, exports and bank files are compared with those of before |
| **The installation itself** | The installer runs from nothing, then a backup is made and restored |
| **Code, secrets and image** | CodeQL analyses the code, Gitleaks searches every commit for secrets, and Trivy fails on a serious known flaw of the image that has a fix |
| **Fixed versions** | Every dependency is locked and its licence checked, and every base image is pinned by its digest |
| **Signed releases** | The image for x86-64 and arm64 comes with the list of its components, and is signed with cosign |

On your own server, `infra/hardening.sh` checks [the protections](docs/self-hosting.md#hardening) while Reimbear runs, one line for each.

## Guides

| For | Read |
|---|---|
| Everybody who spends money for the company | [From the receipt to the money](docs/user-guide.md#everybody) |
| Managers | [Approve, ask and refuse](docs/user-guide.md#whoever-approves) |
| Accounting | [From the review to the bank](docs/user-guide.md#accounting) |
| Administrators | [The first hour, the policy and the settings](docs/user-guide.md#whoever-administers) |
| Whoever runs the server | [Installation, single sign-on, backups and updates](docs/self-hosting.md) |
| Whoever answers for data protection | [Personal data](docs/personal-data.md) |

## Security

Found a security problem? [Report it privately](https://github.com/Kantw00/Reimbear/security/advisories/new), and not in an issue. We confirm within 7 days that we have your report. The [security policy](SECURITY.md) says what to send, and the guide describes [what protects an installation](docs/self-hosting.md#hardening).

## On the roadmap

- Apps for iPhone and Android
- Direct connections to accounting software
- A report as a PDF
- Receipts on S3-compatible storage

What does your company need? Tell us in the [issues](https://github.com/Kantw00/Reimbear/issues).

## For developers

One TypeScript codebase in a pnpm workspace. Docker Compose runs it as a proxy (Caddy), the application, a closed container that opens the files people send, and PostgreSQL, which holds the queue of background jobs too.

| Where | What |
|---|---|
| `apps/api` | The server: Fastify, and an API described with OpenAPI |
| `apps/web` | The web app: React, built with Vite |
| `packages` | The rules: amounts and approvals, countries, cities, accounting exports, payment files, receipt reading, distances, theme |
| `infra` | The image, the installer, backups, and the checks of the installation |
| `e2e` | The browser tests, and the script that takes the pictures of this page |

[Running Reimbear from source](docs/development.md) takes Node.js, pnpm and Docker. `pnpm test` runs the tests of every package, and `pnpm e2e` those in a browser. The [specifications](docs/specs/) hold the scope and the architecture.

Ideas and bug reports are welcome in the [issues](https://github.com/Kantw00/Reimbear/issues). The code itself is written by the maintainers.

## Licence and trademark

Copyright (C) 2026 the Reimbear authors, who hold the rights to the code, the name, the logo and the bear.

- **The code** is under the [GNU Affero General Public License v3.0](LICENSE).
- **The name, the logo and the bear** fall under the [trademark policy](TRADEMARK.md). The files of the logo, in [`brand/logo/`](brand/logo/), are not under the AGPL-3.0. The code that draws the bear in the app is, and the bear that it draws stays a mark.
- **Software by others** in Reimbear keeps its own licences. The build writes those of its packages, the font, the image libraries, the list of cities, age and Node.js in `THIRD-PARTY-NOTICES.txt`, which is in the image, in the app and with each release. The system packages of Alpine Linux in the image keep theirs too: `apk list --installed` names them there.
- **The list of cities** comes from [GeoNames](https://www.geonames.org/), under the [Creative Commons Attribution 4.0 licence](https://creativecommons.org/licenses/by/4.0/), and was changed for Reimbear. The codes of airports come from [OurAirports](https://ourairports.com/data/), in the public domain.

The people, the shops and the amounts on the pictures of this page are invented.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/mark-dark.svg">
    <img src="brand/logo/mark.svg" width="72" alt="The Reimbear bear, whose lower edge is torn like a receipt">
  </picture>
</p>

<p align="center">
  Look at the lower edge of the bear. It is a receipt.<br>
  <a href="https://demo.reimbear.com/demo">Open the live demo</a>
</p>
