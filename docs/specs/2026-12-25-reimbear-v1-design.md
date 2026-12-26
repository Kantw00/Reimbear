# Reimbear v1: product specification

Status: approved on 2026-12-25, changed on 2026-12-26: v1 covers the whole European Union and Switzerland, and receipts are read automatically with AI, through a provider's API key. Milestones 1 to 5 are built, as the first version. It does not yet have a recorded test of the reading on real receipts, the PDF of a report, storage on S3 or the look in emails. Milestones 6 (mobile app) and 7 (opening) remain.

## Context

Reimbear is an open source alternative to Expensify. Companies host it themselves, or [ask the project to host it](https://reimbear.com/#prices). A quick search found no self-hostable tool that covers the whole path from receipt to approval to reimbursement: existing projects target general accounting or personal budgets.

**Decided by the project owner**

- The European Union (27 countries) and Switzerland.
- Accounting works on the web. Employees use the web (desktop) and an Android and iOS app.
- v1 includes automatic receipt reading, mileage, spending rules and batch payments.
- Receipts are read automatically, with AI. There is no other way of reading: an installation adds the API key of an AI provider once; on the hosted version, reading is included.
- Companies are in the European Union and Switzerland, but receipts from any country of the world can be read and entered.
- SSO/SAML in v1.
- A default Reimbear look that any company can customise.
- Reimbear's brand guidelines and logo are created alongside development and approved by the project owner.
- Every feature is open. Revenue comes from hosting and support.

## Goal and limits

**v1 succeeds when** a company in the European Union or Switzerland installs Reimbear, an employee sends a receipt from their phone, the manager approves it, and accounting exports the entries and reimburses through a bank file, without Excel.

**Not in v1:** company cards, bank connections, travel booking, payroll, countries outside the European Union and Switzerland, direct connectors to accounting software (see "Connectors after v1").

**Never:** hold or move money; make a paid service mandatory, except for automatic receipt reading; reserve features for the hosted version.

## Users

| Role | Where | What they do |
|---|---|---|
| Employee | App and web | Photographs, completes, submits, follows reimbursements |
| Manager | App and web | Approves, rejects with a reason, asks for a correction |
| Accountant | Web | Reviews, corrects VAT and account, exports, prepares payments |
| Administrator | Web | Users, categories, rules, country, API key for receipt reading |

One person can hold several roles, but nobody approves their own expenses.

## Workflow and features

**Report states:** draft → submitted → approved → reviewed → exported → reimbursed. A rejection returns the report to draft with a reason. After review a report can no longer be edited; it is corrected by a reversing entry.

**A report is optional.** It groups the expenses of a trip or a project. An expense can also be sent on its own, and then goes through the same states by itself. People comment on a report or on one of its expenses.

1. **Expense:** photo, PDF or manual entry; date, merchant, country of purchase, amount, any currency of the world, taxes per rate, category, project, and attendees for a meal. The app keeps photos offline and sends them when the network returns.
2. **Automatic reading with AI:** prefills fields and flags uncertain ones. The employee always confirms, and can change every field. Whoever approves sees what was changed or typed by hand. A reading failure never blocks entry.
3. **Mileage:** start, end, distance, vehicle. With a key of Geoapify, addresses are proposed and the usual road between them is measured. The person can change the distance, and whoever approves sees both; without the service it is typed. Calculated by the company's own rate if it has set one, else by the country's official rate or scale, with a yearly running total where the scale needs one, as in France. An administrator, an accountant or a manager sets the company's rate; every change is logged and told to the others. No drawn map and no GPS in v1.
4. **Rules:** limit per category, required receipt, maximum delay, probable duplicate (same date, amount and merchant, or same file). Each rule warns or blocks.
5. **Approval:** one manager per employee, a substitute during absence, and an optional second level above an amount. People can be grouped in teams: a team has a manager, and someone who is invited into a team needs no other setting.
6. **Export:** configurable CSV in every country, FEC-compatible for France; ZIP archive of receipts.
7. **Payments:** a pain.001 file to import into the bank, SEPA in EUR and the Swiss SPS standard in CHF. In the six EU countries with another currency, a payment list in CSV, and a pain.001 file once it has been checked with a bank there. The accountant then marks the batch as reimbursed.
8. **Notifications:** email and in-app. Push is postponed: on self-hosted servers it needs a relay run by the app's publisher.

## Reimbear brand and logo

The logo, a bear whose lower edge is torn like a receipt, and the guidelines were approved on 2026-12-25. The files are in `brand/`, and the values in `packages/theme` are the default look. The code is AGPL, but the name and logo stay protected by a trademark policy (`TRADEMARK.md`), so a modified copy cannot present itself as Reimbear.

## Visual customisation

With no setup, a company gets the full Reimbear look. An administrator can change it on the web, preview before publishing, and return to the default in one click.

| Customisable | Where it applies |
|---|---|
| Display name, light and dark logo, site icon | Web, sign-in page, app after sign-in |
| Main colour and accent colour | Buttons, links and charts, in light and dark themes |
| Welcome image and message | Sign-in page |
| Logo, colours and footer | Emails and PDFs |
| Bear and illustrations, shown or hidden | Web and app |

- **Guaranteed legibility:** shades are computed from the chosen colours, and a colour with too little contrast is adjusted. Error and success colours do not change.
- **App store limit:** the app's icon and name on the phone remain "Reimbear". A company that wants its own app can build and publish it itself.
- **No custom CSS in v1:** it would break with each update and create a security risk.
- Free for everyone. A custom web address is possible when self-hosting; on the hosted version it comes after v1.
- All colours and images go through one shared theme (`packages/theme`) from the first screen.

## Receipt reading: automatic, with AI

Reimbear reads every receipt through an AI provider. No reading engine runs on the server, and there is no other mode to choose.

- **On one's own server,** the company adds its own API key once. Set-up asks for it, and administrators see the set-up as unfinished until it is there. The company pays the provider directly: about $0.001 per receipt, or $1 per 1,000, with Claude Haiku 5.5.
- **On the hosted version,** reading is included in the price, with our key.
- **What leaves the server:** the image of the receipt, without its metadata. Nothing else: the AI names one of a fixed list of kinds of expense, and Reimbear finds the company's category itself.
- **Where it is read:** by Anthropic, an American company, through its API. The settings say so, and employees see it before their first photo. The images are not used to train the AI.
- **The person stays in charge:** fields are prefilled, uncertain ones are flagged, and the employee confirms. When the provider cannot be reached, or a receipt cannot be read, the person completes the fields and nothing is blocked.
- **Receipts from the whole world:** any language and script, any currency, with or without decimals, other calendars, local taxes and tips. The merchant's name is kept as printed and also in Latin letters. The date and the currency are marked uncertain when a receipt can be read in two ways.
- The administrator enters the key, tests it, and can replace it. It is stored encrypted with the company's key and never shown again.
- The AI is Claude Haiku 5.5. The reading interface is generic, so others can be added.
- Cost estimate: at most 4,784 image tokens, about 3,000 prompt tokens and 300 output tokens, at $0.10 and $0.50 per million.
- Before it opens, reading is tested on at least 100 real, anonymised receipts from all continents.

## The distance of trips

- **A provider measures it:** Geoapify, on its servers in the European Union, with the data of OpenStreetMap. The interface is generic, so others can be added.
- **The key** is that of the company, tested, stored encrypted and never shown again, or one of the installation, with a number of requests a day for each company. One free account of Geoapify is for one company: whoever hosts several gives each its own key, or asks Geoapify before sharing one.
- **What leaves the server:** the text that is typed or two points, the language, the country of the company and the kind of vehicle. No name, no day, no company.
- **Nobody can forge a measure:** the server keeps each way for the person that it was measured for, and a trip that names one has its very addresses and its kind of vehicle. A changed or typed distance is told to whoever approves.
- **A measure is the length of the usual road,** and no proof that the trip took place. When the road takes a ferry, the crossing can be counted in the kilometres.
- **An impossible measure is refused:** under 100 metres, over 20,000 kilometres, or shorter than the straight line between the two addresses. The distance is then typed.
- **Nothing is blocked** when the provider cannot be reached. The trip is paid by its distance, wherever that comes from.

## Country rules

v1 covers the 27 countries of the European Union and Switzerland. Each country is an isolated module with dated rates: an expense uses the rate in force on its date. Companies can adjust them.

| Topic | Every country has |
|---|---|
| Currency | Its own: EUR in 21 countries, CZK, DKK, HUF, PLN, RON and SEK in the six others, CHF in Switzerland |
| VAT | Its standard and reduced rates, from the official sources, with the date each came into force |
| Mileage | The official rate or scale where one is published, else a rate the company sets |
| Accounting export | A configurable CSV file |
| Payment file | SEPA in EUR, SPS in CHF; the other currencies as said under "Payments" |
| Retention | The legal period where it is confirmed; 10 years by default |

Two countries are worked out in detail first and serve as the model for the others:

| Topic | Switzerland | France |
|---|---|---|
| VAT | 8.1%, 3.8% accommodation, 2.6% reduced | 20%, 10%, 5.5%, 2.1% |
| Recovery | Depends on VAT registration and reporting method | Restaurants: yes, under conditions. Hotels and passenger transport: no |
| Mileage | CHF 0.75/km by car since 2026 | Tax scale by engine power and distance band, +20% for electric, unchanged in 2026 |
| Notable threshold | Swiss Tax Conference model expense policy | Invoice in the company's name above €150 excluding VAT |
| Retention | 10 years | At least 6 years; 10 years by default in Reimbear |

- **Checked or not:** a country is marked "checked" once a local accountant has confirmed its rules, Switzerland and France first. The others show their official source and say that they have not been checked yet.
- **Purchases elsewhere:** taxes of another country are recorded as printed and stay in the cost; only the company's own VAT goes to a VAT account. The exchange rate comes from an official source, with its day, or from the person's card statement.
- **Languages:** the interface stays in the four languages of v1 in every country.

**Legal value of photos.** French rules require a faithful copy: PDF or PDF/A-3, lossless compression, no image processing, a digital fingerprint, a timestamp, and a seal or signature from a qualified certificate.

- v1 keeps the original file untouched, with its SHA-256 fingerprint, its timestamp and a tamper-evident log. The image cropped for reading is a separate copy.
- **v1 does not claim evidential value and asks users to keep the paper.** A certificate-based seal comes later, as an option.

**To be confirmed by a local accountant, country by country, starting with Switzerland and France before release:** VAT recovery (including fuel), export format, retention, and destruction of paper. Some sources consulted are secondary.

## Architecture

One TypeScript codebase in a pnpm monorepo.

```
apps/api        Fastify, API described with OpenAPI, background jobs
apps/web        React + Vite
apps/mobile     Expo (React Native), Android and iOS
packages/core   States, rules, calculations, list of countries; no network or database access
packages/countries   One module per country, dated rates
packages/payments   pain.001
packages/theme      Default look and customisation: web, app, emails, PDFs
```

- **Data:** PostgreSQL, including the job queue (pg-boss), so no Redis. Files on disk or S3-compatible storage.
- **Company isolation:** a company identifier on every table, enforced by PostgreSQL row-level security. A private installation is simply an instance with one company.
- **Amounts:** integers in cents, never floating point. The exchange rate and its source are stored with the expense.
- **Sign-in:** email and password with a second factor, or company SSO with SAML 2.0 and OpenID Connect (Microsoft Entra ID, Google Workspace, Okta, Keycloak).
  - Accounts, sessions, memberships and invitations are Reimbear's own tables and routes, without an authentication framework: see `docs/decisions/0001-identity-layer.md`.
  - Per-company settings: verified domain, account creation at first sign-in, SSO mandatory or not. When SSO is mandatory, a flagged emergency administrator can still sign in with password and second factor: each use is logged, announced to all administrators and ends after one hour.
  - The mobile app opens SSO in the phone's browser. SAML and OpenID Connect go through proven libraries: signature verification is never home-made.
  - SSO is free for everyone. Automatic user provisioning (SCIM) comes after v1.
- **Mobile app:** one published app. At first launch the user chooses the hosted version or scans their server's QR code. The API stays compatible with older app versions.
- **Installation:** `docker compose up`, automatic migrations, documented backup and restore.

Rejected: a mobile website only (apps are required), two separate native apps (double the work), microservices (too heavy to self-host).

## Security layers

Each layer assumes the one before it has failed.

| Layer | What it does |
|---|---|
| **Entry** | A Caddy proxy is the only container reachable from outside. It provides HTTPS with automatic certificates. A company can use its own proxy instead |
| **Networks** | The database sits on an internal network with no internet access and publishes no port |
| **Containers** | Non-root user, read-only file system, no Linux capabilities, no privilege escalation, memory and process limits. Nothing has access to the Docker socket |
| **Application** | Strict content security policy, protected cookies, cross-site request protection, request size and rate limits. Every route declares its access rule and one guard checks it; the server does not start otherwise |
| **Files** | Type checked from the content, size and page limits, never executed or displayed as a web page. Opened only in a container of their own, without network, secret or data. No antivirus: a file is stored encrypted and is not scanned |
| **Data** | Company isolation in PostgreSQL, for business data and for memberships. Receipts, IBANs, API keys and SSO secrets encrypted with one key per company, itself protected by the installation's master key. Session, invitation and reset tokens stored as hashes only. Encrypted and authenticated backups |
| **Secrets** | Read from files, never from the image, the logs or the database. The application never holds the password of the database's owner or superuser: migrations run in their own container |
| **Supply chain** | Images pinned by digest, signed, with a list of components. Dependency, image, code and secret scans block a release on a known high-severity flaw with an available fix |
| **Detection** | Tamper-evident log, and alerts to administrators for a new administrator, an SSO change, emergency access, repeated failures or a changed IBAN |

- **Payments:** a changed IBAN is flagged in the next payment batch until an accountant confirms it.
- **Limit:** whoever controls the server and its master key can read the data. Encryption protects a stolen database, disk or backup, not a compromised server.
- **Before opening (milestone 7):** an independent penetration test, and a published `SECURITY.md` with a private reporting channel.

## Connectors after v1

v1 covers every accounting package through files. Connectors follow one at a time on a common interface: accounts and VAT codes read from the package, the bank accounts of the employees too where it holds them, entries and receipts sent to it, and nothing sent twice even after an interruption.

Candidates: bexio, Abacus, Pennylane, Odoo, Dolibarr, Cegid Loop, Sage and DATEV. Beyond accounting: a public API and webhooks, SCIM, approval from Slack and Microsoft Teams, and invoices received by email.

## General requirements

- **Security:** see "Security layers".
- **Privacy:** GDPR and Swiss FADP, data export and deletion within legal retention limits, no telemetry by default, hosting in Switzerland or the EU.
- **Languages:** English, French, German and Italian in v1. The interface starts in the first language of the browser that is one of the four, else in English; it keeps the choice a person makes and follows their account to every device. A choice of language shows a flag beside the name each language gives itself.
- **Accessibility:** WCAG 2.2 AA on the web.
- **Design:** a polished, animated interface that follows the approved guidelines, quieter on the accounting side. Mock-ups approved before screens are built.
- **Appearance:** light by default, on the web and in the app, whatever the device's setting. Each person can choose dark, or choose to follow their device.

## Licence

AGPL-3.0 for all code. Every feature is open; the project lives from hosting, backups, updates and support.

## Milestones

Each milestone is usable and tested before the next.

1. **Foundation:** monorepo, CI, Docker, companies, accounts, roles, isolation, SSO (SAML and OpenID Connect), Reimbear theme and brand files.
2. **Web workflow:** manual expense with receipt, report, approval, review, log, visual customisation.
3. **Countries:** VAT, mileage, rules and currencies for the EU and Switzerland.
4. **Accounting:** exports and pain.001 files.
5. **Receipt reading:** API key, reading through the provider, test on real receipts.
6. **Mobile app:** photo, offline, approval, server connection by QR code.
7. **Opening:** documentation, independent penetration test, trial with 2 or 3 companies, review by accountants, store release and hosted version.

The public website is developed separately, outside this repository.

## Verification

- Unit tests for calculations: VAT, rounding, mileage bands, rate change on a given date.
- Isolation tests: a company can read nothing that belongs to another, files included.
- pain.001 files validated against the official schemas, then tried in the test environments of a Swiss bank and of a bank in the euro area. Structured addresses, mandatory in Switzerland since 20 November 2026.
- SSO tested automatically with Keycloak, then with real Entra ID and Google Workspace accounts; forged, expired or replayed SAML responses are refused.
- Customisation: contrast checked automatically with extreme colours; screenshots compared on the web, the app, an email and a PDF; one company's theme never appears in another.
- Full workflow automated on a fresh Docker installation, then by hand on an iPhone and an Android phone.
- Security: only the proxy is reachable from outside, containers run with the restrictions above, and a stolen database or backup reveals no receipt or IBAN.
- A real restore from a backup.

## Main sources

- Switzerland, 2026 expenses: <https://www.estv.admin.ch/dam/estv/fr/dokumente/dbst/rundschreiben/dbst-rs-2-215-d-2025-fr.pdf.download.pdf/dbst-rs-2-215-d-2025-fr.pdf>
- European Union, VAT rates: <https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm>
- Switzerland, payments: <https://www.six-group.com/en/products-services/banking-services/payment-standardization/swiss-payments.html>
- Switzerland, retention: <https://www.kmu.admin.ch/kmu/fr/home/actuel/interviews/2022/la-conservation-de-factures-et-pieces-comptables-electroniques-doit-respecter-des-regles-strictes.html>
- France, mileage: <https://www.service-public.gouv.fr/particuliers/actualites/A14686?lang=fr>
- France, VAT: <https://www.legifiscal.fr/tva/tva-regles-declarations/tva-recuperable-frais-restauration.html>
- France, digital copies (2019 article): <https://www.legisocial.fr/actualites-sociales/3343-pieces-dematerialisees-cas-controle-urssaf.html>
- bexio: <https://docs.bexio.com/>
- Pennylane: <https://pennylane.readme.io/docs/supplier-invoicing> and <https://pennylane.readme.io/docs/v2-scopes>
- Odoo: <https://www.odoo.com/pricing>
- Cegid Loop: <https://developers.cegid.com/docreference/BusinessUnits/Loop-Api-Management-Docs/EcritureComptableImportPerso.html>
- Abacus expense module: <https://www.ABACUS.ch/fileadmin/ablage/02_dokumente/01_flyer/fr/flyer_abacus_gestion-des-notes-de-frais_fr.pdf>
- Claude Haiku 5.5: <https://platform.claude.com/docs/en/models/haiku-5-5/overview>
