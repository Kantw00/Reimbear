# What version 1.0.0 left

Three companies, in Switzerland, France and Germany, made by the code of the tag `v1.0.0` on 1 January 2027. Nobody in them exists, and the secrets are encrypted with the key of `test/valid-env.ts`.

- `database.json`: every row of the schemas `app`, `auth` and `ref`, without the sessions, the recovery codes and the outbox.
- `answers.json`: what the API answered to everybody of each company, on every route that only reads. Of a file it has the SHA-256.
- `files`: the folder of the receipts, encrypted.
- `make.ts`: what made them.

`test/update-from-1.0.0.test.ts` brings the database to the present version and asks everything again. Nothing may differ but new fields, which that test lists.

These files stay as they are: a later version has to read them too. To make them again:

1. `git worktree add <folder> v1.0.0`, then `pnpm install` there.
2. Copy `make.ts` to `apps/api/test/fixtures/v1.0.0/make.test.ts` of that folder.
3. In its `apps/api`, run `TZ=Europe/Paris npx vitest run test/fixtures/v1.0.0`, and copy the two JSON files and `files` back. The time zone matters: the archive of the receipts writes the time of each file in the zone of the server, and the test that reads these answers sets the same one.
