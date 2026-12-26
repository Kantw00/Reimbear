# Reimbear

Open source expense management for European companies. Host it yourself, or let us host it for you.

> **Status: first version.** Try it beside your present way of working for one month, and have an accountant check your settings before you rely on it. The rules of each country come from official sources, but no accountant has confirmed them yet.

An employee photographs a receipt, a manager approves the expense, and accounting exports the entries and prepares the reimbursement file for the bank. Reimbear never holds or moves money.

## What it does

- **Expenses from any country**, in any language and currency. An AI reads the photo of the receipt and fills in the fields, the person checks them, and whoever approves sees what was changed. It needs [a key of your company](docs/self-hosting.md#receipt-reading); without one, people type the fields.
- **Reports, or expenses sent alone.** A manager approves, with a substitute during absences and a second level above an amount if you want one. Nobody approves their own expenses.
- **Trips by car**, paid at the official rate or scale of the country, or at the rate of the company.
- **Spending rules** for limits, missing receipts, delays and duplicates. Each one warns or blocks.
- **Review by accounting**, with the VAT and the account of each line, then an **export** as CSV, or as FEC for France, with the receipts in a ZIP.
- **Payment files for the bank**: SEPA in euros and the Swiss standard in francs. In the six other currencies of the European Union, a list of payments.
- **Companies, teams and roles**: employee, manager, accountant and administrator. Someone invited into a team has the right approver from the first day.
- **Sign-in** with a password and a second factor, or with the single sign-on of the company (SAML and OpenID Connect), at no extra cost.
- **Personal data under control**: each person downloads what Reimbear knows of them, and an administrator erases it [once the legal period is over](docs/personal-data.md).
- **An activity log** that detects most changes made from outside. The guide says [what it does not detect](docs/self-hosting.md#the-activity-log).
- **Your own look**: name, logo and colours, on the sign-in page and in the app.
- **Four languages**: English, French, German and Italian.

Companies are in the European Union or Switzerland. Every feature is open source, whether you host Reimbear or we do.

## What it does not do yet

- A PDF of a report
- Receipts stored on S3: they are on the disk of the server
- An app of its own for Android and iOS: on a phone, Reimbear runs in the browser
- Connectors to accounting software: the entries go there as a file
- The look of the company in emails

The [v1 specification](docs/specs/2026-12-25-reimbear-v1-design.md) has the full scope, the architecture and the milestones.

How to use it, for employees, managers, accountants and administrators, is in the [user guide](docs/user-guide.md).

## Self-hosting

Reimbear runs on your own server with Docker Compose: a proxy, the application and its database, with encrypted backups. On a server with Docker, two commands install it:

```sh
git clone https://github.com/Kantw00/Reimbear.git reimbear
reimbear/infra/install.sh
```

The installer asks for the address, the sender of the emails and the mail server, and does the rest. The [self-hosting guide](docs/self-hosting.md) goes on from there: the first company, teams, single sign-on, backups, updates, and what protects the installation.

## Contributing

Ideas and feedback are welcome in the [issues](https://github.com/Kantw00/Reimbear/issues). We are not accepting code yet: the contribution terms still have to be settled.

To run Reimbear from source, see [Running Reimbear from source](docs/development.md). To report a security problem, see the [security policy](SECURITY.md).

## Licence

Copyright (C) 2026 the Reimbear authors, who hold the rights to the code, the name, the logo and the bear.

- The code is under the [GNU Affero General Public License v3.0](LICENSE).
- The name, the logo and the bear fall under the [trademark policy](TRADEMARK.md). The files of the logo, in [`brand/logo/`](brand/logo/), are not under the AGPL-3.0. The code that draws the bear in the app is, and the bear that it draws stays a mark.
- The software by others that Reimbear holds keeps its own licences. The build writes those of its packages, the font, the image libraries, age and Node.js in `THIRD-PARTY-NOTICES.txt`, which is in the image, in the app and with each release. The system packages of Alpine Linux in the image keep theirs too: `apk list --installed` names them there.
