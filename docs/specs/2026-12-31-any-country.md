# Companies in any country

Status: decided on 31 December 2026, for version 1.1. It changes the first version, which lets in companies of the European Union and Switzerland only ([specification](2026-12-25-reimbear-v1-design.md)). Receipts from every country are read already.

## What it is for

A company in any country can use Reimbear, from setup to "paid", and no number on the way is wrong.

## The rule behind it

Reimbear brings what comes from a named source. Everything else is entered by somebody of the company, or stays as the receipt prints it. What nobody has entered is said to be missing. It is never guessed.

| Topic | Reimbear brings, everywhere | The company enters | When nobody has |
|---|---|---|---|
| Country, currency, day | The countries of ISO 3166-1 and Kosovo, a proposed currency, the time zone of the browser | It confirms all three | The setup does not go on |
| Taxes | Their names, amounts and rates as printed | Whether it gets tax back on purchases. If so, its rates, their first day, and the share of each category | They stay in the cost |
| Mileage | The distance | A rate, by the kilometre or by the mile | The trip waits for a rate |
| Exchange rates | The European Central Bank by day, else the European Commission by month, with the name and the day | A rate, or the amount on the card | The person types what the card was charged |
| Payment | A list with the name, the account, the bank code, the amount and the reference | Its own account, if it wants the list | Each person is marked as paid by hand |
| Keeping receipts | Nothing | A number of years | Nothing is erased |

For the 28 countries of the first version nothing changes.

## Decisions

1. **Two kinds of country.** `COUNTRIES` stays the list of the 28 countries that Reimbear has rules for. The country of a company is any code of ISO 3166-1, or `XK` for Kosovo. The compiler keeps the two apart, because a list with two meanings gives wrong answers: a company in the United States is no member state, and nobody has checked its taxes.
2. **The currency is chosen,** and only proposed by the country. Neither can change later, because old amounts would change their meaning.
3. **One time zone for each company.** It decides which day it is, for expenses, exchange rates, mileage and the monthly limit of the reading. Without one, a calculation fails instead of taking the zone of the server. Somebody in a zone further ahead may already enter the day that has begun there.
4. **Taxes are written down in one of two ways.** *Rates*: one tax on each line, as in the first version. *As printed*: names and amounts from the receipt, all of it cost. A company with rules of ours starts with rates. Any other starts as printed, and changes to rates if it gets tax back and enters its own. Outside the 28 countries the share that is recovered is 0% until accounting sets it for a category.
5. **Several taxes on one price** (Canada, India) are kept by name and amount, and are cost. What the company claims back, it claims outside Reimbear for now. The page of the export says so.
6. **Miles are kept as typed.** A rate by the mile is calculated from the miles, never from kilometres. An own rate is one number, without yearly bands.
7. **An account without an IBAN** has a number and a bank code, with the names that people know there. Only an IBAN has check digits that can be tested everywhere, so any other account is typed twice.
8. **Files for the bank** exist for companies of the 28 countries, in euros and in Swiss francs. Everybody else gets the list. It is a list to type from, and it says so.
9. **Without a period, nothing is erased.** No number of years is safe everywhere, and an erased receipt does not come back.
10. **What people type is read as people write it there.** Indian grouping is understood. Where a text can mean two amounts in a currency with three decimals, Reimbear asks.

## What it does not do, and says

- It has no tax rules, mileage rates or periods for a country outside the 28. More come later, topic by topic, each from an official page that names the year, and only as an offer that a company accepts.
- It makes no tax return, and does not say that a receipt is enough to get a tax back.
- It speaks four languages.
- A company with branches in two countries is one country here.
