# Milestone 1: Foundation Implementation Plan

> **Status on 2026-12-26.** Built and reviewed: Tasks 1 to 4, the theme package and the web shell (part of Task 8), and the containers, hardening checks and CI security jobs (part of Task 10). Tasks 5 to 9 are being rewritten. Three designs of the identity layer were built as experiments and compared; accounts, sessions, companies and SSO will be built on our own tables and routes, with `@node-saml/node-saml` and `openid-client` for the protocols, instead of Better Auth. The text of Tasks 5 to 10 below is the earlier draft and will be replaced.

**Goal:** A company can install Reimbear with one command, invite its people, give them roles, and sign in by password with a second factor or by company SSO, with no access to any other company's data.

**Architecture:** One Fastify server exposes an OpenAPI-described API and serves the built React app. Better Auth owns identity (users, sessions, companies, members, SSO). Business tables are reached only through `withCompany`, which sets the company for one transaction; PostgreSQL row-level security enforces it.

**Tech Stack:** Node 26, TypeScript 7.1, pnpm 12, Fastify 5.12, Better Auth 1.7 with `@better-auth/sso`, Drizzle ORM 0.45, PostgreSQL 18, pg-boss 12, React 19 and Vite 8, Vitest 5, Playwright 1.66, Biome 2.6.

**Spec:** `docs/specs/2026-12-25-reimbear-v1-design.md`

## Global Constraints

- Licence AGPL-3.0; every dependency must have a compatible open licence.
- PostgreSQL only: no Redis, no mandatory paid service, no telemetry.
- Every business table has `company_id` and an enforced row-level security policy.
- Nobody approves their own expenses; roles can be combined.
- All interface and email text exists in English, French, German and Italian.
- Web meets WCAG 2.2 AA. All colours come from `packages/theme`, whose default is the approved Reimbear theme in `brand/tokens.json`.
- Pages load nothing from other sites: fonts and scripts are bundled.
- Package names are `@reimbear/<folder>`. All repository content is in English.
- SSO is available to every company, with no licence check.
- SAML goes through `@better-auth/sso`; no home-made XML or signature code.
- Versions are pinned exactly in the lockfile; container images are pinned by digest.
- Secrets are read from files (`*_FILE`), and never logged.
- Only the proxy publishes a port. No container mounts the Docker socket.
- Container images used by tests are pinned by digest too, in `apps/api/test/support/images.ts`.
- Tests that expect a PostgreSQL refusal assert the error code (`cause.code`), not the message.

## Prerequisites

`pnpm` and a Docker-compatible engine are needed on the development machine. Integration tests use real PostgreSQL and Keycloak containers, never mocks. With Colima, the test setup points testcontainers at Colima's socket by itself (`useLocalDockerSocket`), so no variable has to be exported.

## Review Focus

1. A person belongs to two companies and switches while a request is running: each request keeps the company it started with (Task 3).
2. An administrator makes SSO mandatory with a broken configuration: the emergency administrator can still sign in by password and second factor (Task 7).
3. The last administrator is removed or loses the role: the change is refused (Task 5).
4. An SSO email matches an existing password account in an unverified domain: accounts are not linked (Task 7).
5. The server restarts during an email send: the invitation is still delivered (Task 5).

## File Structure

```
apps/api/src/config.ts            environment parsing
apps/api/src/server.ts            buildServer, plugins, static web files
apps/api/src/db/                  client, roles, schema, migrations, withCompany
apps/api/src/crypto/secrets.ts    encryption of stored secrets
apps/api/src/audit/log.ts         tamper-evident log
apps/api/src/auth/                Better Auth setup, request guard, SSO policy
apps/api/src/companies/           setup, invitations, members, settings
apps/api/src/jobs/                pg-boss and email sending
apps/web/src/                     pages, components, i18n
packages/core/src/roles.ts        roles and permissions
packages/theme/src/               tokens and CSS variables
apps/api/src/security/            headers, request protection, alerts
infra/                            Dockerfile, Caddyfile, compose files, backup scripts
e2e/                              Playwright tests
```

**Identity tables exception:** `user`, `session`, `account`, `verification`, `organization`, `member`, `invitation`, `two_factor` and `sso_provider` belong to Better Auth, because a person can exist before joining a company. They are reachable only by the `reimbear_auth` database role. Business code uses `reimbear_app`, which cannot read them.

---

### Task 1: Workspace, server skeleton and CI

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json`, `.github/workflows/ci.yml`, `apps/api/src/config.ts`, `apps/api/src/server.ts`, `apps/api/src/main.ts`
- Test: `apps/api/test/config.test.ts`, `apps/api/test/health.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: NodeJS.ProcessEnv): Config`; `buildServer(config: Config): Promise<FastifyInstance>`
- `Config`: `{ publicUrl: URL; databaseUrl: string; authDatabaseUrl: string; ownerDatabaseUrl: string; secretKey: Buffer; setupToken: string; smtpUrl: string; mailFrom: string; signups: 'closed' | 'open'; port: number }`

- [ ] **Step 1: Write the failing tests**

```ts
test('refuses a secret key that is not 32 bytes', () => {
  expect(() => loadConfig({ ...valid, SECRET_KEY: 'short' })).toThrow('SECRET_KEY must be 32 bytes, base64 encoded')
})
test('closes sign-ups by default', () => expect(loadConfig(valid).signups).toBe('closed'))
test('reads a secret from a file, and refuses both forms at once', () => {
  expect(loadConfig({ ...withoutSecretKey, SECRET_KEY_FILE: keyFile }).secretKey).toEqual(key)
  expect(() => loadConfig({ ...valid, SECRET_KEY_FILE: keyFile })).toThrow('Set SECRET_KEY or SECRET_KEY_FILE, not both')
})
test('health and OpenAPI respond', async () => {
  const app = await buildServer(loadConfig(valid))
  expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' })
  expect((await app.inject('/api/openapi.json')).json().openapi).toMatch(/^3\.1/)
})
```

- [ ] **Step 2:** Run `pnpm --filter api test`. Expected: FAIL, modules not found.
- [ ] **Step 3:** Implement both functions, using zod for `loadConfig` and `@fastify/swagger` for the document. Environment variables: `PUBLIC_URL`, `DATABASE_URL`, `AUTH_DATABASE_URL`, `OWNER_DATABASE_URL`, `SECRET_KEY`, `SETUP_TOKEN`, `SMTP_URL`, `MAIL_FROM`, `SIGNUPS` (default `closed`), `PORT` (default `3000`). The three database URLs, `SECRET_KEY`, `SETUP_TOKEN` and `SMTP_URL` can each be given instead as `<NAME>_FILE`, the path of a file holding the value. Error messages name the variable and never include its value. Root scripts: `lint`, `typecheck`, `test`, `build` (`e2e` arrives with Task 8).
- [ ] **Step 4:** CI runs four parallel jobs on pull requests and on `main`: `lint`, `typecheck`, `unit` (every package except the API) and `integration` (the API package, whose tests may start containers). Third-party actions are pinned to a full commit SHA, with the version in a comment. Workflow permissions are read-only.
- [ ] **Step 5:** Run `pnpm lint && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 6:** Commit `chore: set up workspace, API skeleton and CI`.

### Task 2: Roles and permissions

**Files:**
- Create: `packages/core/src/roles.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/roles.test.ts`

**Interfaces:**
- Produces: `type Role = 'employee' | 'manager' | 'accountant' | 'admin'`; `type Permission = 'expense.create' | 'report.approve' | 'report.review' | 'export.create' | 'payment.prepare' | 'member.manage' | 'settings.manage' | 'audit.read'`; `can(roles: readonly Role[], permission: Permission): boolean`; `canApprove(input: { roles: readonly Role[]; actorId: string; ownerId: string }): boolean`

- [ ] **Step 1: Write the failing tests**

```ts
test.each([
  ['employee', ['expense.create']],
  ['manager', ['expense.create', 'report.approve']],
  ['accountant', ['expense.create', 'report.review', 'export.create', 'payment.prepare', 'audit.read']],
  ['admin', ['expense.create', 'member.manage', 'settings.manage', 'audit.read']],
] as const)('%s has exactly its permissions', (role, expected) => {
  expect(ALL_PERMISSIONS.filter((p) => can([role], p)).sort()).toEqual([...expected].sort())
})
test('roles combine', () => expect(can(['employee', 'accountant'], 'export.create')).toBe(true))
test('nobody approves their own expenses', () =>
  expect(canApprove({ roles: ['manager', 'admin'], actorId: 'a', ownerId: 'a' })).toBe(false))
```

- [ ] **Step 2:** Run `pnpm --filter core test`. Expected: FAIL.
- [ ] **Step 3:** Implement, also exporting `ALL_PERMISSIONS: readonly Permission[]`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(core): add roles and permissions`.

### Task 3: Database and company isolation

**Files:**
- Create: `apps/api/src/db/{client,schema,with-company,migrate}.ts`, `apps/api/src/db/migrations/0001_foundation.sql`, `apps/api/vitest.config.ts`, `apps/api/test/global-setup.ts`, `apps/api/test/support/{docker,images,postgres}.ts`
- Modify: `apps/api/package.json` (the build copies `src/db/migrations/*.sql` to `dist/db/migrations/`)
- Test: `apps/api/test/isolation.test.ts`

**Interfaces:**
- Produces: `type RoleName = 'reimbear_auth' | 'reimbear_app' | 'reimbear_jobs'`; `migrate(ownerUrl: string, roles: readonly { name: RoleName; password: string }[]): Promise<void>`; `createDb(url: string): Db`, with `type Db = NodePgDatabase<Schema> & { $client: pg.Pool }`; `type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>`; `withCompany<T>(db: Db, companyId: string, fn: (tx: Tx) => Promise<T>): Promise<T>`; table `companySettings` (`companyId` uuid primary key, `country: 'CH' | 'FR'`, `currency: 'CHF' | 'EUR'`, `locale: 'en' | 'fr' | 'de' | 'it'`, `ssoRequired: boolean`)
- Test support, used by every later API test: `createTestDatabase(): Promise<{ ownerUrl: string; appUrl: string; authUrl: string; jobsUrl: string; drop(): Promise<void> }>`; `tablesWithoutForcedRls(ownerDb: Db): Promise<string[]>`; `useLocalDockerSocket(): void`

**Decisions, verified by experiment (see the database research notes):**
- Driver `pg` with `drizzle-orm/node-postgres`. `OWNER_DATABASE_URL` must be a superuser or have BYPASSRLS, because the owner of a table under FORCE ROW LEVEL SECURITY sees no row otherwise.
- `migrate` takes a session advisory lock, creates or alters the three roles in code (LOGIN, NOBYPASSRLS, password from its argument, safely quoted, and tolerating "already exists"), then applies the SQL files in order, each in a transaction, recording them in `public.schema_migration`. SQL files never contain a password.
- Hand-written SQL is the source of truth for schemas, grants and policies; `schema.ts` only describes tables for types. The first file creates schemas `auth`, `app` and `pgboss` (the last owned by `reimbear_jobs`), revokes everything from PUBLIC, and gives `reimbear_app` usage on `app` only. No default privileges: every table gets explicit grants.
- Every `app` table: `ENABLE` and `FORCE ROW LEVEL SECURITY`, and one policy `FOR ALL TO reimbear_app USING (company_id = nullif(current_setting('app.company_id', true), '')::uuid) WITH CHECK (the same)`.
- `withCompany` refuses an id that is not a UUID and any handle that is not the pool-backed `Db` (a nested call would become a savepoint and leak its company), then opens a transaction and calls `set_config('app.company_id', companyId, true)`. A session-level `SET app.company_id` must never appear in the code base.
- `reimbear_app` gets `idle_in_transaction_session_timeout = '30s'`.
- Enable Biome's rule against floating promises for the API package if version 2.6 has it: a query that is not awaited can run after commit, in another company's transaction.
- Tests: Vitest `globalSetup` calls `useLocalDockerSocket()`, starts one PostgreSQL 18 container (image pinned by digest in `test/support/images.ts`, tmpfs at `/var/lib/postgresql`), runs `migrate` once into a template database, and each test file clones it with `createTestDatabase()`.

- [ ] **Step 1: Write the failing tests** against companies A and B, inserted by the owner

```ts
test('a query without a company returns nothing', async () => {
  expect(await db.select().from(companySettings)).toEqual([])
})
test('company A cannot read or write company B', async () => {
  const rows = await withCompany(db, A, (tx) => tx.select().from(companySettings))
  expect(rows.map((r) => r.companyId)).toEqual([A])
  await expect(withCompany(db, A, (tx) => tx.insert(companySettings).values({ ...defaults, companyId: B })))
    .rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(withCompany(db, A, (tx) => tx.update(companySettings).set({ companyId: B })))
    .rejects.toMatchObject({ cause: { code: '42501' } })
})
test('concurrent requests keep their own company', async () => {
  const ids = await Promise.all(Array.from({ length: 50 }, (_, i) =>
    withCompany(db, i % 2 ? A : B, async (tx) => (await tx.select().from(companySettings))[0]?.companyId)))
  ids.forEach((id, i) => expect(id).toBe(i % 2 ? A : B))
})
test('a pooled connection never carries a company over', async () => {
  await withCompany(oneConnectionDb, A, (tx) => tx.select().from(companySettings))
  expect(await oneConnectionDb.select().from(companySettings)).toEqual([])
})
test('withCompany refuses a transaction and a malformed id', async () => {
  await expect(withCompany(db, A, (tx) => withCompany(tx as unknown as Db, B, async () => 1)))
    .rejects.toThrow('withCompany needs the database handle, not a transaction')
  await expect(withCompany(db, "x' or '1'='1", async () => 1)).rejects.toThrow('The company id must be a UUID')
})
test('every business table enforces isolation', async () => {
  expect(await tablesWithoutForcedRls(ownerDb)).toEqual([])
})
test('the app role cannot reach the identity or job schemas', async () => {
  await expect(db.execute(sql`select * from auth."user"`)).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(db.execute(sql`select * from pgboss.job`)).rejects.toMatchObject({ cause: { code: '42501' } })
})
test('migrate is safe to repeat and to run twice at once', async () => {
  await Promise.all([migrate(ownerUrl, roles), migrate(ownerUrl, roles)])
  await migrate(ownerUrl, roles)
})
```

- [ ] **Step 2:** Run `pnpm --filter @reimbear/api test isolation`. Expected: FAIL.
- [ ] **Step 3:** Implement `migrate`, the first SQL file, `createDb` and `withCompany` as decided above.
- [ ] **Step 4:** Implement the test support and the global setup. Prove `tablesWithoutForcedRls` works by creating a table without a policy in one test and expecting its name.
- [ ] **Step 5:** Run again, then `pnpm lint && pnpm typecheck && pnpm build`. Expected: PASS, and `dist/db/migrations/0001_foundation.sql` exists.
- [ ] **Step 6:** Commit `feat(api): add database with enforced company isolation`.

### Task 4: Stored secrets and tamper-evident log

**Files:**
- Create: `apps/api/src/crypto/secrets.ts`, `apps/api/src/audit/log.ts`, `apps/api/src/db/migrations/0002_secrets_and_audit.sql`
- Modify: `apps/api/src/db/schema.ts`
- Test: `apps/api/test/secrets.test.ts`, `apps/api/test/audit.test.ts`

**Interfaces:**
- Consumes: `withCompany`, `Db`, `Tx`, `createTestDatabase`, `Config.secretKey` (the master key)
- Produces: `deriveKey(masterKey: Buffer, label: string): Buffer` (HKDF-SHA256, 32 bytes); `encryptSecret(key: Buffer, plain: string, context: string): string`; `decryptSecret(key: Buffer, stored: string, context: string): string`; `companyKey(tx: Tx, masterKey: Buffer, companyId: string): Promise<Buffer>`; `encryptedText(getKey: () => Buffer, context: string)`, a Drizzle column type for master-key columns only; `createAuditLog(masterKey: Buffer): { recordEvent(tx: Tx, event: AuditEvent): Promise<void>; verifyLog(tx: Tx): Promise<{ ok: true } | { ok: false; brokenAt: number }> }` with `type AuditEvent = { companyId: string; actorId: string | null; action: string; targetId?: string; data?: Record<string, unknown> }`

**Decisions, verified by experiment (see the database research notes, sections 3 and 4):**
- Secrets: AES-256-GCM from `node:crypto`, a random 12-byte nonce, stored as `v1.<base64url of nonce, ciphertext and tag>`. The `context` string is authenticated with the ciphertext, so a value copied to another row or column does not decrypt.
- `companyKey` creates a random 32-byte key at first use and stores it in `app.company_key`, wrapped with a key derived from the master key (label `company-key`, context the company id). The table allows `SELECT` and `INSERT` only. Two concurrent first uses must return the same key.
- `encryptedText` reads its key when a value is written or read, never when the table is declared. A column of this type cannot be used in an equality filter.
- Log: table `app.audit_event` with primary key `(company_id, seq)`, `occurred_at timestamptz(3)` set by the application, `prev_hash` and `hash`. `reimbear_app` may only `SELECT` and `INSERT`. Before reading the last event, take `pg_advisory_xact_lock` on the company. Keep READ COMMITTED.
- `hash = HMAC-SHA256(auditKey, prev_hash + "\n" + canonical JSON of { v: 1, companyId, seq, occurredAt, actorId, action, targetId, data })`, hex, where `auditKey = deriveKey(masterKey, 'audit-log')` and canonical JSON has sorted keys and no spaces. The first `prev_hash` is 64 zeros. With a keyed hash, someone who can write to the database but does not hold the master key cannot rewrite history.
- Known limit, to state in the code and the self-hosting guide: removing the most recent events is not detected without an anchor outside the database. The guide is written by Task 10: the text it must carry is in Task 10, step 7a.

- [ ] **Step 1: Write the failing tests**

```ts
test('the same secret encrypts differently and decrypts', () => {
  const [a, b] = [encryptSecret(key, 'CH93', 'iban:1'), encryptSecret(key, 'CH93', 'iban:1')]
  expect(a).not.toBe(b)
  expect(a).toMatch(/^v1\./)
  expect(decryptSecret(key, a, 'iban:1')).toBe('CH93')
})
test('an altered secret is refused', () => expect(() => decryptSecret(key, flipOneByte(stored), 'iban:1')).toThrow())
test('a secret moved to another context is refused', () => expect(() => decryptSecret(key, stored, 'iban:2')).toThrow())
test('each company has its own key, stored only in wrapped form', async () => {
  const [a, b] = [await keyOf(A), await keyOf(B)]
  expect(a.equals(b)).toBe(false)
  expect(await rawCompanyKeyRow(A)).not.toContain(a.toString('base64url'))
  const [first, second] = await Promise.all([keyOf(C), keyOf(C)])
  expect(first.equals(second)).toBe(true)
})
test('the app cannot update or delete events', async () => {
  await expect(withCompany(db, A, (tx) => tx.delete(auditEvent))).rejects.toMatchObject({ cause: { code: '42501' } })
  await expect(withCompany(db, A, (tx) => tx.update(auditEvent).set({ action: 'x' }))).rejects.toMatchObject({ cause: { code: '42501' } })
})
test('an event changed by the owner is detected', async () => {
  await ownerDb.execute(sql`update app.audit_event set action = 'x' where company_id = ${A} and seq = 2`)
  expect(await withCompany(db, A, (tx) => audit.verifyLog(tx))).toEqual({ ok: false, brokenAt: 2 })
})
test('an event rewritten with a plain SHA-256 chain is detected', async () => {
  await rewriteWithUnkeyedHashes(ownerDb, B, 1)
  expect(await withCompany(db, B, (tx) => audit.verifyLog(tx))).toEqual({ ok: false, brokenAt: 1 })
})
test('20 concurrent events form one unbroken chain', async () => {
  await Promise.all(Array.from({ length: 20 }, () => withCompany(db, C, (tx) => audit.recordEvent(tx, eventC))))
  expect(await withCompany(db, C, (tx) => audit.verifyLog(tx))).toEqual({ ok: true })
})
test('a company sees only its own events', async () => {
  expect((await withCompany(db, A, (tx) => tx.select().from(auditEvent))).every((e) => e.companyId === A)).toBe(true)
})
```

- [ ] **Step 2:** Run `pnpm --filter @reimbear/api test secrets audit`. Expected: FAIL.
- [ ] **Step 3:** Implement `secrets.ts` and the migration for `app.company_key`.
- [ ] **Step 4:** Implement `log.ts` and the migration for `app.audit_event`. `tablesWithoutForcedRls` must still return nothing.
- [ ] **Step 5:** Run again, then `pnpm lint && pnpm typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(api): encrypt stored secrets and add activity log`.

### Task 5: Accounts, companies and invitations

**Files:**
- Create: `apps/api/src/auth/auth.ts`, `apps/api/src/auth/guard.ts`, `apps/api/src/companies/{routes,service}.ts`, `apps/api/src/jobs/{queue,email}.ts`, `apps/api/src/jobs/templates/{en,fr,de,it}.ts`
- Test: `apps/api/test/companies.test.ts`, `apps/api/test/email-jobs.test.ts`

**Interfaces:**
- Consumes: `can`, `withCompany`, `recordEvent`, `Config`
- Produces: `createAuth(deps: { config: Config; authDb: Db; queue: Queue }): Auth`; `requireMember(permission?: Permission): preHandlerHookHandler`, which sets `request.member: { userId: string; companyId: string; roles: Role[] }`; `enqueueEmail(message: { to: string; locale: 'en' | 'fr' | 'de' | 'it'; template: 'invitation' | 'verify-email' | 'reset-password'; data: Record<string, string> }): Promise<void>`
- Routes: `POST /api/setup`, `GET /api/companies/current`, `PATCH /api/companies/current`, `GET /api/members`, `PATCH /api/members/:id`, `DELETE /api/members/:id`, `POST /api/invitations`, `GET /api/audit-events`

- [ ] **Step 1: Write the failing tests**

```ts
test('setup needs the token and works once', async () => {
  expect((await setup({ token: 'wrong' })).statusCode).toBe(403)
  expect((await setup({ token })).statusCode).toBe(201)
  expect((await setup({ token })).statusCode).toBe(409)
})
test('an employee cannot invite', async () => expect((await invite(employee, 'x@example.com')).statusCode).toBe(403))
test('an invitation works once, for its own address', async () => {
  expect((await accept(link, 'other@example.com')).statusCode).toBe(403)
  expect((await accept(link, 'x@example.com')).statusCode).toBe(200)
  expect((await accept(link, 'x@example.com')).statusCode).toBe(410)
})
test('the last administrator stays', async () => {
  expect((await setRoles(admin, admin.memberId, ['employee'])).json().code).toBe('LAST_ADMIN')
  expect((await removeMember(admin, admin.memberId)).json().code).toBe('LAST_ADMIN')
})
test('a member of A cannot act on a member of B', async () => expect((await setRoles(adminA, memberB, ['admin'])).statusCode).toBe(404))
test('an email survives a restart', async () => {
  await enqueueEmail(message); await restartQueue()
  await expect.poll(() => mailbox.count(message.to)).toBe(1)
})
```

- [ ] **Step 2:** Run `pnpm --filter api test companies email-jobs`. Expected: FAIL.
- [ ] **Step 3:** Use Better Auth's `organization` plugin on the `auth` schema; a company is an organization, and roles are stored as a list. Invitations expire after 7 days. Email addresses must be verified.
- [ ] **Step 4:** Implement routes and the queue. Lock the company's member rows before a role change or removal, so two simultaneous changes cannot remove the last administrator. Every change calls `recordEvent`. pg-boss retries an email 5 times with increasing delay.
- [ ] **Step 5:** Run again. Expected: PASS.
- [ ] **Step 6:** Commit `feat(api): add companies, members and invitations`.

### Task 6: Password sign-in and second factor

**Files:**
- Modify: `apps/api/src/auth/auth.ts`, `apps/api/src/auth/guard.ts`
- Test: `apps/api/test/sign-in.test.ts`

**Interfaces:**
- Consumes: `createAuth`, `requireMember`
- Produces: error codes `SECOND_FACTOR_SETUP_REQUIRED` and `RATE_LIMITED`

- [ ] **Step 1: Write the failing tests**

```ts
test('a password account must set up a second factor before company data', async () => {
  const res = await get('/api/companies/current', passwordOnlySession)
  expect([res.statusCode, res.json().code]).toEqual([403, 'SECOND_FACTOR_SETUP_REQUIRED'])
})
test('a code and a recovery code each work once', async () => {
  expect(await signInWith(code)).toBe(200); expect(await signInWith(code)).toBe(401)
  expect(await signInWith(recovery)).toBe(200); expect(await signInWith(recovery)).toBe(401)
})
test('unknown and known addresses get the same answer', async () => {
  expect(await failedSignIn('nobody@example.com')).toEqual(await failedSignIn('known@example.com'))
})
test('the sixth failure in a minute is refused', async () => expect((await failTimes(6)).code).toBe('RATE_LIMITED'))
test('a password reset ends other sessions', async () => expect((await resetThenUse(oldSession)).statusCode).toBe(401))
```

- [ ] **Step 2:** Run `pnpm --filter api test sign-in`. Expected: FAIL.
- [ ] **Step 3:** Configure the `twoFactor` plugin with TOTP and 10 recovery codes, passwords of at least 12 characters, and rate limits stored in PostgreSQL. If the plugin accepts a TOTP code twice, store the last accepted time step per user.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): require a second factor for password accounts`.

### Task 7: SSO with SAML and OpenID Connect

**Files:**
- Create: `apps/api/src/auth/sso.ts`, `apps/api/src/auth/sso-routes.ts`, `apps/api/test/support/{keycloak,saml-idp}.ts`
- Modify: `apps/api/src/auth/auth.ts`, `apps/api/src/db/schema.ts`
- Test: `apps/api/test/sso.test.ts`, `apps/api/test/saml-attacks.test.ts`

**Interfaces:**
- Consumes: `createAuth`, `encryptedText`, `companySettings.ssoRequired`, `recordEvent`
- Produces: `ssoOptions(config: Config): SSOOptions`; `isPasswordAllowed(input: { ssoRequired: boolean; isEmergencyAdmin: boolean }): boolean`; `member.emergencyAccess: boolean`
- Routes: `GET|POST /api/sso/providers`, `DELETE /api/sso/providers/:id`, `POST /api/sso/providers/:id/verify-domain`, `POST /api/sso/providers/:id/test`

- [ ] **Step 1: Write the failing tests**

```ts
test.each(['saml', 'oidc'])('%s creates an employee at first sign-in', async (kind) => {
  expect((await signInThroughKeycloak(kind, 'new@acme.test')).roles).toEqual(['employee'])
})
test.each([
  'unsigned', 'signed by another key', 'expired', 'without timestamps', 'wrong audience',
  'replayed', 'unsolicited', 'signature wrapping', 'SHA-1 signature', "another company's provider",
])('refuses a SAML response: %s', async (attack) => {
  const res = await postSaml(attack)
  expect(res.statusCode).toBeGreaterThanOrEqual(400)
  expect(await sessionCount()).toBe(0)
})
test('an unverified domain never links to an existing account', async () => {
  expect(await signInUnverified('known@example.com')).toMatchObject({ linked: false, session: null })
})
test('mandatory SSO blocks passwords except emergency access', () => {
  expect(isPasswordAllowed({ ssoRequired: true, isEmergencyAdmin: false })).toBe(false)
  expect(isPasswordAllowed({ ssoRequired: true, isEmergencyAdmin: true })).toBe(true)
})
test('SSO cannot become mandatory without a successful test and an emergency administrator', async () => {
  expect((await requireSso(untested)).json().code).toBe('SSO_NOT_TESTED')
  expect((await requireSso(noEmergencyAdmin)).json().code).toBe('EMERGENCY_ADMIN_REQUIRED')
})
test('client secrets are not readable in the database', async () => expect(await rawProviderRow()).not.toContain(clientSecret))
```

- [ ] **Step 2:** Run `pnpm --filter api test sso saml-attacks`. Expected: FAIL.
- [ ] **Step 3:** Set `domainVerification.enabled: true` and `saml: { enableInResponseToValidation: true, allowIdpInitiated: false, requireTimestamps: true, clockSkew: 120000, algorithms: { onDeprecated: 'reject' } }`. The timestamp default in 1.7.32 is `false`, so it must be explicit.
- [ ] **Step 4:** Store `oidc_config` and `saml_config` with `encryptedText`. Block provider URLs that resolve to private addresses unless `SSO_ALLOW_PRIVATE_NETWORK=true`, needed when a self-hosted Keycloak is on the same network. Only an administrator of the company can manage its providers.
- [ ] **Step 5:** SSO users skip Reimbear's second factor, which their identity provider handles. Emergency access requires password, second factor and an audit event at each use.
- [ ] **Step 6:** Run again. Expected: PASS. If a SAML attack is accepted, stop and report it instead of patching the library locally.
- [ ] **Step 7:** Commit `feat(api): add SAML and OpenID Connect sign-in`.

### Task 8: Reimbear theme and web application

**Files:**
- Create: `packages/theme/src/{tokens,css}.ts`, `apps/web/src/{main,router,api}.tsx`, `apps/web/src/i18n/{en,fr,de,it}.json`, `apps/web/src/pages/{Setup,SignIn,SecondFactor,AcceptInvitation,Members,CompanySettings,SsoSettings,ActivityLog}.tsx`
- Test: `packages/theme/test/contrast.test.ts`, `apps/web/test/i18n.test.ts`, `e2e/foundation.spec.ts`

**Interfaces:**
- Consumes: routes from Tasks 5 to 7, through types generated from `/api/openapi.json`; `brand/tokens.json` and `brand/logo/*.svg`
- Produces: `type Theme = { name: string; logo: { light: string; dark: string }; colors: { light: ColorTokens; dark: ColorTokens }; radius: number; fontFamily: string }`; `type ColorTokens = Record<'background' | 'panel' | 'text' | 'textMuted' | 'border' | 'primary' | 'onPrimary' | 'link' | 'success' | 'successBackground' | 'warning' | 'warningBackground' | 'danger' | 'dangerBackground', string>`; `reimbearTheme: Theme`, built from `brand/tokens.json`; `themeToCss(theme: Theme): string`; `contrast(a: string, b: string): number`

- [ ] **Step 1: Write the failing tests**

```ts
test.each(['light', 'dark'] as const)('%s text and buttons are readable', (mode) => {
  const c = reimbearTheme.colors[mode]
  expect(contrast(c.text, c.background)).toBeGreaterThanOrEqual(4.5)
  expect(contrast(c.textMuted, c.panel)).toBeGreaterThanOrEqual(4.5)
  for (const k of ['success', 'warning', 'danger'] as const) expect(contrast(c[k], c[`${k}Background`])).toBeGreaterThanOrEqual(4.5)
  expect(contrast(c.onPrimary, c.primary)).toBeGreaterThanOrEqual(4.5)
})
test('all languages have the same keys', () => {
  for (const messages of [fr, de, italian]) expect(keys(messages)).toEqual(keys(en))
})
test('components contain no fixed colours', async () => expect(await hexColoursIn('apps/web/src')).toEqual([]))
```

- [ ] **Step 2:** Write `e2e/foundation.spec.ts`: set up a company, enrol the second factor, invite an employee, accept in a second browser, change a role, configure Keycloak SSO, sign in through it, and find each action in the activity log. Run `axe` on every page and expect no violations; repeat at 390 px width and expect no horizontal scroll.
- [ ] **Step 3:** Run `pnpm test && pnpm e2e`. Expected: FAIL.
- [ ] **Step 4:** Implement the theme and pages, following `brand/README.md`. Bundle Gabarito with `@fontsource-variable/gabarito`. Language follows the user's setting, then the browser. Errors state what happened and what to do next.
- [ ] **Step 5:** Run again. Expected: PASS.
- [ ] **Step 6:** Commit `feat(web): add foundation screens with the Reimbear theme`.

### Task 9: Application protection and alerts

**Files:**
- Create: `apps/api/src/security/{headers,request-guard,alerts}.ts`, a migration for `app.alert`
- Modify: `apps/api/src/server.ts`, `apps/api/src/auth/sso-routes.ts`, `apps/api/src/companies/service.ts`
- Test: `apps/api/test/security.test.ts`

**Interfaces:**
- Consumes: `enqueueEmail`, `recordEvent`, `requireMember`
- Produces: `registerSecurity(app: FastifyInstance, config: Config): Promise<void>`; `raiseAlert(tx: Tx, alert: { companyId: string; kind: 'admin-added' | 'sso-changed' | 'emergency-access' | 'repeated-failures'; actorId: string | null }): Promise<void>`

- [ ] **Step 1: Write the failing tests**

```ts
test('pages forbid inline scripts and framing', async () => {
  const csp = (await app.inject('/')).headers['content-security-policy']
  expect(csp).toContain("script-src 'self'"); expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).not.toContain('unsafe-inline')
})
test('session cookies are protected', async () => expect(await sessionCookie()).toMatch(/HttpOnly.*Secure.*SameSite=Lax/i))
test('a change sent from another site is refused', async () => expect((await patchFrom('https://evil.test')).statusCode).toBe(403))
test('a body over 1 MB is refused', async () => expect((await postBytes(1_048_577)).statusCode).toBe(413))
test('every route declares its access', () => expect(routesWithoutAccessRule(app)).toEqual([]))
test('logs contain no secret', async () => expect(await logsAfterSignInAndSsoSetup()).not.toMatch(secretsUsed))
test('all administrators are told about a new administrator', async () => {
  await setRoles(admin, employee.memberId, ['admin'])
  await expect.poll(() => mailbox.subjectsFor(otherAdmin.email)).toContain('New administrator in Acme')
})
```

- [ ] **Step 2:** Run `pnpm --filter api test security`. Expected: FAIL.
- [ ] **Step 3:** Use `@fastify/helmet` for headers and check `Origin` on every state-changing request. Exempt only the SAML response endpoint, which receives a cross-site POST by design and is protected by its signature and request identifier.
- [ ] **Step 4:** Each route declares `config.access` as `'public'` or a `Permission`; the server refuses to start if one is missing. Trust proxy headers only from the configured proxy.
- [ ] **Step 5:** Run again. Expected: PASS.
- [ ] **Step 6:** Commit `feat(api): add request protection and security alerts`.

### Task 10: One-command installation, backup and restore

**Files:**
- Create: `infra/Dockerfile`, `infra/Caddyfile`, `SECURITY.md`, `compose.yaml`, `compose.dev.yaml`, `.env.example`, `infra/{backup,restore,smoke}.sh`, `docs/self-hosting.md`
- Modify: `README.md`, `.github/workflows/ci.yml`
- Test: `infra/smoke.sh`, `infra/hardening.sh`

**Interfaces:**
- Consumes: `migrate`, `buildServer`, the built web app
- Produces: image `reimbear` for `linux/amd64` and `linux/arm64`; `backup.sh <file>`; `restore.sh <file>`

- [ ] **Step 1:** Write `smoke.sh`: start a fresh installation, create a company, back up, delete all volumes, restore, sign in, and check that `verifyLog` returns `{ ok: true }`. It exits non-zero on any failure and always removes its own containers.
- [ ] **Step 2:** Write `hardening.sh`, which fails unless: only the proxy publishes a port; the database cannot reach the internet; every container has a read-only root, `cap_drop: ALL` (the proxy may add `NET_BIND_SERVICE`), `no-new-privileges`, and memory and process limits; the app runs as non-root; no container mounts the Docker socket; `docker inspect` shows no secret; and a backup contains no readable company name.
- [ ] **Step 3:** Run both scripts. Expected: FAIL, no image.
- [ ] **Step 4:** Build a multi-stage image that runs as a non-root user. `compose.yaml` contains Caddy, the app and PostgreSQL on two networks: `edge` (Caddy and app) and `data` (app and PostgreSQL, `internal: true`). An `external-proxy` profile replaces Caddy for companies that have their own. Migrations run at start under an advisory lock. Missing secrets stop the start with the exact command that generates them.
- [ ] **Step 5:** `restore.sh` refuses a non-empty database. Backups are encrypted with `age` for a public key chosen by the administrator. They exclude `SECRET_KEY`, and the guide says to store it separately, since encrypted data is lost without it.
- [ ] **Step 6:** CI scans dependencies and the image with Trivy, code with CodeQL and history with Gitleaks. Release images are signed with cosign and carry a component list.
- [ ] **Step 7:** Write `docs/self-hosting.md`: install, HTTPS with Caddy or an existing proxy, email, SSO, update, backup, restore. Update the README status.
- [ ] **Step 7a (owed to Task 4):** `docs/self-hosting.md` must state the known limit of the activity log, which Task 4 states in `apps/api/src/audit/log.ts` and could not write in the guide, because the guide did not exist in its lane. Task 4 is not complete until the guide says this, in a section on the activity log:

  > The activity log detects a change made in the database by someone who does not hold the secret key: an event that was changed, added, moved, or removed from the middle of the log. It does not detect the removal of the most recent events, however many, up to the whole log: what remains is a shorter log that still verifies, an emptied log verifies like the log of a company that has done nothing yet, and nothing outside the database records how long the log was. Someone who holds both the secret key and write access to the database can rewrite the whole log.
- [ ] **Step 8:** Run both scripts and add them as CI jobs. Expected: PASS.
- [ ] **Step 9:** Commit `feat: add Docker installation, backup and restore`.

## Manual check before closing the milestone

Sign in with a real Microsoft Entra ID account and a real Google Workspace account. This needs access to both services and cannot run in CI.
