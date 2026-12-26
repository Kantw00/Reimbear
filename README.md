# Reimbear

Open source expense management for European companies. Host it yourself, or let us host it for you.

> **Status: early development. Not ready for production.** The Docker installation can be tried, but the application only answers a health check so far.

An employee photographs a receipt, a manager approves it, and accounting exports the entries and prepares the reimbursement file for the bank. Reimbear never holds or moves money.

## Planned for v1

- Web for everyone, plus an Android and iOS app for employees and managers
- Receipt reading that can run entirely on your own server, with no AI API required
- Swiss and French VAT and mileage rules
- Spending rules, approvals and a full activity log
- Accounting exports and bank payment files (SEPA and Swiss)
- SSO with SAML and OpenID Connect, free for everyone
- Your own logo and colours

Every feature is open source, whether you host Reimbear or we do.

Read the [v1 specification](docs/specs/2026-12-25-reimbear-v1-design.md) for the full scope, architecture and milestones.

## Self-hosting

Reimbear runs on your own server with Docker Compose: a proxy, the application and its database, with encrypted backups. The [self-hosting guide](docs/self-hosting.md) covers installation, HTTPS, email, updates, backup and restore, and what protects the installation.

## Contributing

Ideas and feedback are welcome in the [issues](https://github.com/Kantw00/Reimbear/issues). We are not accepting code yet: the contribution terms still have to be settled.

## Licence

[GNU Affero General Public License v3.0](LICENSE).
