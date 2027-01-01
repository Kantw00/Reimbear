# Personal data

What Reimbear keeps about people, how each person takes a copy of it, and how a company erases it once nobody has to keep it. This page describes what the software does. It is not legal advice.

In the app, each person finds their copy under "Your data" on the page "Account". An administrator finds the rest under "Old data" on the page "Company". The requests to the API behind them are named below, for whoever wants to call them from elsewhere.

## What a person can download

Every member of a company can download what Reimbear knows of them in that company: `POST /api/privacy/export`. The answer is a ZIP that holds:

- `data.json`, with the account and the membership, the sessions, the settings, the expenses with their trips, each distance in metres and, if it was entered in miles, in miles too, and with what each expense says for the expense policy, the reports with every version that was sent and every decision on them, the comments, the decisions and the notices of the person, their vehicles, the ways that were measured for their trips with both addresses and where these are on the map, their bank accounts by the end of the number, with the holder, the address and, without an IBAN, the bank, what they were paid, and a list of what they did and when;
- the folder `receipts`, with each receipt exactly as it was sent.

Nobody else is named in it. Where a manager or an accountant did something with a report, the file says what and when, with the reason that they gave, and not who. A manager finds their own decisions there with the number of each report, and nothing of whose it was. The comments of other people are not in it, and the page of each report still shows them. A reason or a comment is a free text: the person who wrote it can have named someone.

Three things are not in it, because they are secrets and not information: the password and the codes of the second factor, of which only a hash or an encrypted form is stored, and the whole number of a bank account, with or without an IBAN.

With single sign-on, the file lists only the sessions that came from the same company. Someone who has left a company cannot sign in to it any more. When they write to the company for their data, an administrator downloads the same file for them: `POST /api/privacy/leavers/{userId}/export`, with their own password, or a sign-in with single sign-on of the last ten minutes. The account goes on without the company, so of the account this file holds only the name, the email address and the language, and it lists only the sessions that came from the company.

Each download is an event in the activity log, which names whose data it was.

## How long receipts are kept

From its first submission, a receipt is locked: nobody can delete it before the end of a period. The period is counted from the end of the year in which the report was submitted, or reviewed if that came later.

- **In the European Union and Switzerland,** its length is the one that the company chose, and never less than the one of its country. That one is written in `retentionYears` of each file in `packages/countries/src/data`, and is ten years where we could not confirm it.
- **In every other country,** Reimbear does not know what the law asks for. An administrator enters the years, from 1 to 30. **Until then there is no period, and nothing that was submitted is ever erased,** neither on this page nor when somebody leaves. Personal data is then kept without an end, which the law of your country may not allow: enter the period early.

A receipt keeps the latest date it was ever given. If the company makes its period longer, the longer one counts. With a first period, each receipt that was submitted before gets its date too.

The year is that of the time zone of the company. After a change of the zone, what was submitted in the last hours of a year can be kept a year longer than before, and never shorter.

## What is erased after that

Nothing goes by itself. `GET /api/privacy/retention` tells an administrator how many reports are past their date, and since when the oldest of them is. `POST /api/privacy/erase` erases them, once the administrator has confirmed the numbers and given their password again, or signed in again with single sign-on in the last ten minutes. This cannot be undone. One request erases a few hundred reports at most and answers `more` when some are left: ask for the numbers again and repeat it. The page "Company" does that, and shows how far it is.

| Erased | Kept |
|---|---|
| Receipts, their pages and what was read on them | The SHA-256 of each receipt |
| Merchants, notes, attendees and titles | Amounts, currencies, days, categories and projects, and the taxes with their names |
| The places of a trip, and the way that was measured between them | Its distance, in kilometres or in miles as it was sent |
| The cities of an expense: that of a hotel, and those between which somebody travelled | The meal, how many people and nights, whether it was a flight or a train, the days of the booking and of the departure, and the distance |
| What the policy said of an expense, and what was compared with a limit | The rule that it was above, without a city |
| Comments, explanations, and the reasons of decisions | Who decided, what and when |
| The same texts in each version that was sent, and in the corrections of the accountant | The SHA-256 of each version |
| The entries written for an export, once all its reports are erased | Accounts, booked amounts, and the numbers of the entries and of the export |
| The file of a payment, and why it was cancelled, once all its reports are erased | What was paid, to whom, and the SHA-256 of the file |
| Bank accounts of people that are no longer used, once no payment file names them | That there was one |
| The name and the registration of a vehicle that is no longer used, once all its trips are erased | Its kind |

An expense that was withdrawn, and a receipt that was replaced after a submission, are erased in the same way, at their own dates. A receipt stays while a report that is kept holds it.

A report that was sent back is a draft again, and its owner can go on with it for years. It is erased as a whole, so it waits for the last change of each expense in it, and it stays as long as it holds an expense that was never submitted.

A bank account is no longer used once it was refused or replaced, or once its owner has left and nothing is on its way to be paid. A vehicle is no longer used once it was archived or its owner has left. They are counted with the rest that can be erased. The period of an account that nothing was ever paid to, or of a vehicle without a trip, is counted from the year in which it was entered, or in which the account was decided on.

The database itself decides what is past its date. The application can only ask it to erase what is due, and gives it neither a date nor a list.

The files of the receipts leave the disk seven days later, and an erasure is an event in the activity log, with the number of reports, expenses and receipts. The log holds no text of an expense, so it is still complete and can still be verified.

**Backups.** A backup that was made before an erasure still holds what was erased. Keep backups no longer than you need, and if you restore one, erase again.

## Bank accounts

A person enters their account once, and somebody else confirms it. Reimbear stores the name of the holder, their address, and either the IBAN or, without one, the country and the name of the bank, its code, the account number and, where the banks ask for it, the kind of account. All of this is encrypted in the database. The end of the number stands beside it, so that people can tell two accounts apart.

- The person sees the number of their own account whole only when they enter it, and its end afterwards. An account without an IBAN stays whole for whoever entered it, because no check digits show a mistake.
- Whoever confirms the account sees it whole, and that is an event in the activity log.
- The file for the bank and the list hold the accounts that they pay. The list can also have the addresses of everybody in it: the user guide says [when](user-guide.md#a-file-for-the-bank-or-a-list). Reimbear keeps both encrypted, and erases them as the table above says. What an accountant downloaded is on their computer, where Reimbear erases nothing: delete it there once the payment is made.

## When receipts are read by an AI

Where a company has added [its key](self-hosting.md#receipt-reading), the image of each receipt goes to Anthropic, an American company, with everything that is printed on it. That can be a name, the guests of a meal, an address or the last digits of a card. Reimbear adds nothing about the person.

**Anthropic stores data in the United States.** The reading itself can run in any country where it has computers, unless you restrict the workspace of your key to the United States in the [settings of Anthropic](https://platform.claude.com/docs/en/manage-claude/data-residency), for a price that is a tenth higher (read on 1 January 2027).

The company decides, and answers for it. Many countries have conditions for sending personal data abroad, inside the European Union and outside it. In Japan, for example, the consent of the person can be needed, and Quebec can ask for a written assessment first. So before you add the key:

- ask whoever advises your company on data protection what your law asks for;
- tell your people. Reimbear also tells each person before their first receipt is read;
- look whether your country is among those that [Anthropic serves](https://platform.claude.com/docs/en/api/supported-regions). Some are not.

Without the key, no image leaves your server and people type the fields. Everything else works the same.

## The ways between two addresses

Where a company has the distance of its trips measured, a service finds the addresses that a person chooses and measures the road between them: [Self-hosting](self-hosting.md#the-distance-of-trips) says what it is sent. An address can be somebody's home, so little is kept of it.

- What a person types to find an address is not stored, and neither are the addresses that they do not choose.
- A way that was measured is stored with its two addresses, where they are on the map, the kind of vehicle, the distance and the time. It belongs to the person: nobody else can use it for a trip. Whoever sees the trip sees its two addresses, as those of any trip.
- A way that no trip uses is deleted after thirty days. A way that a trip uses goes with the last trip that has it: when that trip is deleted, or when its places are erased.
- How many requests a company made is counted for each day, and not whose they were.
- No address is written in a log.

## What an expense says for the expense policy

Where a company has an expense policy, an expense can say more than its receipt: which meal it was and for how many people, the city of a hotel and the number of nights, and for a journey whether it was a flight or a train, the two cities, the distance between them, and the days of the booking and of the departure. Each can be left empty, except one that a rule which blocks needs: it is asked for before the expense can be sent. A trip by car has none of them. Where receipts are read by AI, what the receipt says of these is proposed and kept with the rest of what was read on it, also in a company without a policy. The instructions of the AI forbid it to write down the name of a traveller or a guest, a number of a ticket, a booking, a loyalty card, a passport, a seat or a room, the class, and a meal that was ordered on board. The picture of the receipt can still show them.

- Whoever sees the expense sees them, as its merchant and its day.
- What the policy says is kept with an expense when it is sent: the limits that applied, the sums, and what could not be checked because nobody said it. Of a sum over a day, a month or a year, whoever approves and accounting see what it comes to and how many other expenses are in it. Only its owner sees which ones.
- A rule that only informs leaves nothing at all.
- The cities, and the numbers that stand for them, are erased with the merchant, in each version that was sent too. What the policy said and what was compared go with them.
- What somebody types on the page "Expense policy", to read what a trip may cost, is not stored.
- The policy itself names nobody. Who changed it, from what and to what, is in the history of the settings.

## When someone leaves

Remove the person from the company first. Their drafts can then go at once, without waiting for any date: `GET /api/privacy/retention` lists who has left, with the email address of each, first those with something that can go, and `POST /api/privacy/erase` with the id of the person deletes it. That is every draft that was never submitted, the expenses and receipts that were never submitted, the vehicles and the measured ways that no kept trip needs, the notices and the settings, and the bank accounts that were never paid to.

What was submitted stays until its date. While a report of the person is still on its way to its payment, the bank account and the settings stay too: ask again after the payment.

The name and the email address stay with the membership, because the reports, the decisions and the activity log refer to it. When somebody changes their name, the activity log of each of their companies keeps the old and the new one, because whoever confirms a bank account must be able to see that a name is new. The account itself belongs to the person, who can use it in other companies.
