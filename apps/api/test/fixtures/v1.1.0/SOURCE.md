# What version 1.1.0 left

Six companies, made by the code of the tag `v1.1.0` on 1 January 2027. Nobody in them exists, and the secrets are encrypted with the key of `test/valid-env.ts`.

- **Switzerland, France and Germany**, with all that the database of 1.0.0 has too: a reversal, a payment that was cancelled, a file for the bank. In Switzerland one person is paid from a list beside that file, and there is a key for the reading of receipts.
- **The United States**: taxes as printed, miles with a rate by the mile, accounts with a routing number, another time zone than on the first day, and an expense in a currency that has only a rate of the month.
- **Japan**: rates of its own, a currency without decimals, a period for keeping receipts.
- **Kuwait**: a currency with three decimals, accounts with an IBAN that no file for a bank reaches.

Each has an expense policy with a rule of every kind, a team with exceptions, and the same expenses: a hotel above its limit with a reason, one without its nights, one in a town that was typed, a table with guests, a day of meals, a flight that was booked late, and a taxi that a limit blocks. Its reports are in every state from draft to reimbursed.

- `database.json`: every row of the schemas `app`, `auth` and `ref`, without the sessions, the recovery codes and the outbox.
- `answers.json`: what the API answered to everybody of each company, on the routes that only read. Of a file it has the SHA-256. Left out are the routes about signing in, those that belong to no company, the official amounts of the states with the example that is made of them, which change each year, and the pictures of receipts, which a service makes that did not run.
- `files`: the folder of the receipts, encrypted.
- `make.ts`, `story.ts`, `policy.ts` and `companies.ts`: what made them.

`test/update-from-1.1.0.test.ts` brings the database to the present version and asks everything again. Nothing may differ but new fields, which that test lists.

These files stay as they are: a later version has to read them too. To make them again:

1. `git worktree add <folder> v1.1.0`, then `pnpm install` there.
2. Copy `companies.ts`, `policy.ts` and `story.ts` to `apps/api/test/fixtures/v1.1.0` of that folder, and `make.ts` beside them as `make.test.ts`.
3. In its `apps/api`, run `TZ=Europe/Paris npx vitest run test/fixtures/v1.1.0`, and copy the two JSON files and `files` back. The time zone matters: the archive of the receipts writes the time of each file in the zone of the server, and the test that reads these answers sets the same one.
