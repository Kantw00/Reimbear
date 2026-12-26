# Decision 0001: the identity layer is our own code, with narrow protocol libraries

- **Status:** accepted on 2026-12-26
- **Scope:** accounts, sessions, second factor, companies, members, invitations and company SSO (SAML 2.0 and OpenID Connect)
- **Built in:** milestone 1

## Context

Reimbear needs people to sign in by password with a second factor, or through their company's identity provider. A person can belong to several companies, each with its own rules: one may require SSO while another does not. The specification also asks that a company's data stays isolated in PostgreSQL, that every change to members or settings is in a tamper-evident log, and that Reimbear can be hosted by a company with one command.

The first plan chose an authentication framework, Better Auth 1.7 with its organization, two-factor and SSO plugins. Research on the package sources then showed what using it within our rules would take:

- Most of its HTTP routes would have to be closed and the rest wrapped in routes, hooks and a guard of ours.
- Several behaviours that we would depend on are not documented API, so each upgrade would have to be rechecked.
- It stores session tokens in clear and has no option to store them hashed.
- Its model keeps one "active organization" per session, where we need the company to come from each request.

Before building, three designs were written, each with experiments on PostgreSQL 18 and on the candidate libraries. The experiments were run a second time, and the designs were compared on security, verifiability, dependency risk, fit with the specification, delivery risk and fit with later milestones.

## Options

### A. Better Auth, hardened

Keep the framework and all three plugins. Reach it only through declared routes, close everything else, add our guard, our rate limits and our activity-log writes around it.

- Least code of ours: about 2,900 lines.
- Largest reliance on a fast-moving dependency: 43 packages, about 90 releases of the framework in twelve months and 29 published advisories, 20 of them in 2026 (none affects the version that was studied).
- Session tokens stay in clear in the database. A signed cookie lowers the risk but does not remove it.
- Six undocumented behaviours would carry security rules.

### B. Hybrid

Keep the framework only as an in-process engine for passwords, the second factor and the session row, never reachable over HTTP. Companies, memberships, invitations, SSO, rate limits and the guard are ours.

- Strong isolation: company rows under row-level security.
- A second cookie makes up for the tokens stored in clear.
- The most code of ours (about 4,100 lines) and the largest dependency tree (about 45 packages), for a saving estimated at 1,000 to 1,500 lines.
- Two models joined by a bridge that is not a published contract.

### C. Own core, narrow libraries

No authentication framework. Our own tables and routes. A library only where a protocol or a primitive demands one: `@node-saml/node-saml` for SAML, `openid-client` for OpenID Connect, and `node:crypto` for Argon2id, HMAC, AES-GCM and the time-based second factor.

- About 4,000 lines of ours, of which about 2,000 decide who is signed in.
- 25 added packages, used through their public calls only.
- Every requirement can be read and tested in this repository.

## Decision

We build option C. Better Auth is not used.

Several ideas from options A and B are added to it; they are listed under "What we took from the other designs".

## Reasons

In order of weight:

1. **It is the only design that meets every requirement as written.** Session, invitation, reset and verification tokens are stored as SHA-256 hashes only, so a copied database or backup holds no usable token.
2. **Nothing is reachable that the project did not write.** Every route is declared by us with its access rule, and the server refuses to start when a route has none. No library registers a route.
3. **A change and its log entry commit together, by construction.** A membership or settings change and its activity-log event are written in one transaction on one connection.
4. **The smallest dependency tree**, with public calls only, so an upgrade cannot silently change a rule we rely on.
5. **The evidence held.** The experiments of this design gave the same results the second time: 34 SAML cases, 240 raced rounds on the last administrator under two isolation levels, the RFC vectors for Argon2id and the second factor, and the address checks for outbound requests.

## What the design is

- **Tables.** Sixteen identity tables in the schema `auth`, written by hand in SQL and reached only by the database role `reimbear_auth`. Roles are a checked list. The rows that belong to a company (memberships, invitations, SSO providers and their domains) are under forced row-level security.
- **One guard.** One hook decides each request: who the person is, which company the request is for (from the `X-Company-Id` header, never from the session), their roles, and whether the way the session was opened satisfies that company's rules. The tabs of a browser share the session, so the web app also says whose page a request comes from (`X-User-Id`): when someone else has signed in since, the request is refused with `SESSION_CHANGED`, and the page makes place for theirs.
- **Passwords and second factor.** Argon2id from `node:crypto`. The second factor is RFC 6238 on `node:crypto`; the last accepted time step is stored, so a code works once. Ten single-use recovery codes. No "trust this device".
- **SAML.** `@node-saml/node-saml` verifies signatures and checks issuer, audience, time window, request identifier and replay. Three small checks of ours add refusals the library does not make by itself: a signature or digest made with SHA-1 (the underlying XML signature library still supports that algorithm), an assertion whose conditions carry no validity period, and a recipient that is not our endpoint. They read a document the library has already parsed, and they can only refuse. A response, SAML or OpenID Connect, finishes only in the browser that started the sign-in, through a cookie whose hash is stored with the sign-in request, and a sign-in starts only from our own page.
- **OpenID Connect.** `openid-client` with PKCE, state, nonce and signature checks. Requests to an identity provider go through a fetch of ours that refuses private addresses at connection time.
- **Invariants in the database.** A company always keeps one administrator. A company that requires SSO also keeps one emergency administrator and one tested provider with a verified domain. One trigger function holds all three, also against concurrent requests.
- **Emails.** Written to an outbox in the transaction of the change, then sent by the job queue, at least once. An alert is such an email, to everyone who is an administrator when the change is made.
- **Limits on attempts.** What limits guessing counts failures, for an address and for an account, so an office of many people behind one address is not taken for an attacker. An attempt holds a place from its arrival until its outcome is known: no more are checked at once than may still fail, the others wait for their turn, and one that turns out right gives its place back. Guesses that are sent together are therefore limited like guesses sent one by one, and a right password of one's own wins no guess back. An address makes at most 200 requests a minute to such a route, which bounds the work of the server, and whoever is refused is told how long to wait.
- **A first password.** An account that came by single sign-on has no password. A link to its verified mailbox gives it the first one, asked for on the page for a forgotten password or with a valid invitation of another company, and the second factor is then set up as for anyone. The account keeps the mark of a password that came this way, because the mailbox must not be a way round the identity provider: the guard refuses such a session, with `SSO_REQUIRED`, in a company that the person enters through a provider, and in any company that requires single sign-on, as for every password. A company is entered through a provider when an enabled one has the domain of the address among its verified ones, or when the person has an identity at an enabled one. The identity counts by itself, whatever the domains are now: an account keeps its address when the provider gives another one, and an old domain can end up in other hands, with its mailboxes. The same rule decides whether a link is sent and what the page of an invitation offers. Emergency access, and passwords that an account had from the start, are outside it. While every company of the person is entered through a provider, the email leads to the sign-in through the company instead of giving a link. Before a provider is disabled or deleted, the page says how many people have no other way in, and they are told by email what to do.
- **What a provider may say about an address.** An address that the provider calls unverified is refused, and so is any address outside the domains that the company verified for this provider. Many providers say nothing about `email_verified`, and their silence is taken for a yes. Within its verified domains, a silent provider can therefore make an account for an address, link a person whom it has not named before to the verified account of the address, and use the invitation that waits for the address. We accept this because the company proved that the domain is its own, and whoever runs a domain can read its mailboxes and any link that is sent there. The damage stays in that company: a session of a provider opens no other one, the address of the account never changes, and the owner of an account that is linked is told by email. Two things it cannot do. An account that is linked already is not linked to a second person at the same provider. And a person whom it knows gets no invitation through a new address that belongs to another verified account: the sign-in is refused with a page that says so, and the invitation, with its roles, stays open for its owner. A provider where people can type any address as their own is not fit for this, and `docs/self-hosting.md` says so.
- **Unverified accounts.** They exist only with open sign-ups. The password of an account whose address was never verified opens nothing, and whoever proves the address replaces the account. A sign-in to one is answered like a wrong password, because another answer would tell a stranger who had just signed up with an address that nobody had it before. The mailbox gets a new link instead.

## What we took from the other designs

- Forced row-level security on the company-owned identity rows, with four narrow read rules for the places that must look across companies: a person's own memberships, the list of a person's companies, the enabled providers that know a person, and the discovery of a provider from an address's domain.
- The mandatory-SSO invariants in the database, beside the last-administrator rule.
- Session lifetimes that depend on how the session was opened: 12 hours for an SSO session, one hour and one company for emergency access. The emergency event and the alert to all administrators are written before access is given.
- Column-level rights for the identity role on the company settings table.
- Database errors are never logged with their message, which can hold query parameters.
- A committed list of the routes, one access matrix run on every route, and a server that refuses to start when a public route that changes state declares no rate limit.
- Rate-limit keys stored as a keyed hash, so the table holds neither addresses nor emails.
- A canary test that tells us when the SAML library starts refusing SHA-1 by itself, so that our check can go.
- Linking at SSO sign-in only to a verified address in a verified domain.

## Consequences we accept

1. **Nobody outside the project has reviewed this code yet.** About 2,000 lines decide who is signed in. They have tests of the attacks that we know, and no outside opinion: an independent penetration test is still to come.
2. **More code and more calendar time now.** About 4,000 lines of product code and about as many lines of tests, in twelve identity tasks where the first plan had three.
3. **One rule of the specification is reworded.** "SAML relies on a proven library, never on home-made code" becomes "signature verification is never home-made". The three checks named above are the only code of ours that reads SAML XML, apart from test fixtures.
4. **The SAML chain rests on `xml-crypto` and `@xmldom/xmldom`**, as with every Node SAML library. Both have a history of advisories. Versions are pinned exactly, the size of a response is capped before parsing, and the attack suite runs on every dependency change.
5. **`undici` is a second copy** beside the one inside Node, chosen so that the address we check is the address we connect to.
6. **Every further sign-in feature is ours to build:** passkeys, single logout, encrypted assertions, signed requests, metadata import, sign-in started at the identity provider, change of email address.
7. **Interoperability knowledge is ours to acquire.** Keycloak runs in CI. Microsoft Entra ID and Google Workspace are checked by hand before the milestone closes.
8. **The rate limiter is simple.** A fixed window allows a burst at its boundary, wrong passwords from an address close the password sign-in to its other people for up to a minute, and the per-account limit lets someone delay a known person's password sign-in for up to 15 minutes. SSO sign-in is not affected and administrators are alerted.
9. **The identity role is wider than first planned.** It reads three columns of every company's settings (its id, its language, and whether SSO is required). For the company of its transaction it can also create the settings, switch "SSO required", add events to the activity log and read them, and create and read the company's key. Because an invitation can name a team, it also reads which teams that company has and which one takes newcomers, puts the person who joins into one, and clears the manager and the substitute of someone who comes back; it can set neither. It cannot read any other business table, and the business role still cannot read any identity table.
10. **`crypto.argon2` is young** (in Node since 24.7), and it ties password hashing to the Node version. A test holds the RFC 9106 vector.
11. **Losing both the authenticator and the recovery codes needs the installation's operator**, who runs a command on the server. No administrator route resets another person's second factor, because an account can belong to several companies.

## Planned for later milestones

Only the tables milestone 1 uses are created. The following are designed in outline and not built:

- **Mobile app sign-in through the phone's browser.** The server acts as a small authorisation server for its own app, with PKCE. A column that tells a web session from a mobile one, and one small table for one-time codes.
- **SCIM provisioning.** A table `auth.scim_token`, one more origin for a membership, and routes under `/scim/v2` that call the same member service, so each change has its log event. Deactivation marks the membership as removed.
- **API tokens and webhooks.** A table `auth.api_token` with a company, a permission list and an expiry. The guard resolves a bearer token and applies the same permission rule. Webhooks are business-side.
- **Re-encryption after a change of the secret key.** Second-factor secrets, recovery-code hashes and SSO client secrets depend on it; sessions do not.
- **Possible later:** passkeys, identity provider metadata import, signed requests and encrypted assertions, single logout.

## How to reverse it

The SAML code sits behind one module and the attack suite does not depend on the library behind it, so the SAML library can be replaced without touching the rest. Replacing the whole layer by a framework would mean migrating the sixteen tables; nothing else in the product reads them, and business code only sees `request.member`.
