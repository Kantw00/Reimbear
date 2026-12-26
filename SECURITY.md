# Security policy

## Reporting a vulnerability

Please do not open a public issue, and do not describe the problem in a discussion or a pull request.

Report it privately on GitHub: open the [Security tab](https://github.com/Kantw00/Reimbear/security) of the repository and choose **Report a vulnerability**, or go straight to the [report form](https://github.com/Kantw00/Reimbear/security/advisories/new). You need a GitHub account. Only the maintainers can read what you send.

## What to include

- What the problem is, and what an attacker could do with it.
- The version or the commit you tested, and how Reimbear is installed: with the Compose file of this repository as it is, behind your own proxy, or changed in some other way.
- The steps to reproduce it, or a proof of concept.
- What you already know about the cause or a possible fix, if anything.
- Whether someone else already knows about it.
- The name to thank in the advisory, if you want to be named.

Remove every secret and every personal detail first. Never send the content of the `secrets` folder, a backup, or data about real people.

## What to expect

- We confirm that we have your report within 7 days.
- We tell you whether we can reproduce the problem, and we keep you informed while we work on a fix.
- When the fix is published, we publish a security advisory that describes the problem and thanks you, unless you prefer not to be named.
- We ask you to keep the problem private until then. If we have no fix after 90 days, you are free to publish.

There is no bug bounty.

## Supported versions

Fixes go to the latest version and to the `main` branch. Earlier versions get none: the [self-hosting guide](docs/self-hosting.md#updates) says how to update.

## What has been checked

Every change is tested against the attacks that we know, and the code, its dependencies and the image are scanned for known flaws. Nobody outside the project has audited Reimbear yet.

## What is in scope

Everything in this repository: the application, the container image, the Compose files and the scripts in `infra`. What matters most to us:

- **Between companies.** Someone in one company reads or changes anything of another one, files included.
- **Signing in.** Someone gets into an account without its password and second factor, or without the identity provider of the company: passwords, sessions, recovery codes, invitations, links in emails, SAML, OpenID Connect and emergency access.
- **Rights inside a company.** Someone does what their role does not allow, approves their own expense, or sees an expense that is not theirs to see.
- **Money.** A bank account, an amount or a payment file is changed without the people who must confirm it knowing.
- **Files.** A receipt that someone sends runs code, reaches another file or the network, or does harm in the browser of the person who opens it.
- **What is encrypted or authenticated.** A receipt, an IBAN or a key can be read from a stolen database, disk or backup, a changed backup is restored, or a change in the middle of the activity log is not found.
- **What leaves the server.** More than the image of a receipt goes to the AI provider, or the server connects to an address that someone else chose.

Test on your own installation only, never on one that holds other people's data.

These are not vulnerabilities:

- Someone who controls the server and holds the secret key can read the data. This is a known limit, described in the [self-hosting guide](docs/self-hosting.md#the-limit-of-this-protection).
- The removal of the most recent events of the activity log by someone who can write to the database. The guide says [what the log detects](docs/self-hosting.md#the-activity-log).
- A weakness that only exists after the hardening settings of the Compose file were removed.
- A flaw in software that Reimbear uses, when Reimbear's use of it cannot be exploited. Report it to that project, and not in our issues. Tell us too if a version pinned in this repository has to change.
