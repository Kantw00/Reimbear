# Reimbear brand guidelines

How Reimbear looks, moves and speaks. Follow this page when you build a screen, an email, a PDF or anything else that carries the Reimbear name.

The name, the logo and the bear belong to the Reimbear authors, and are not covered by the code licence: read the [trademark policy](../TRADEMARK.md) before you use them outside this project.

## What is in this folder

| Path | Content |
|---|---|
| `logo/mark*.svg` | The bear alone |
| `logo/mark-small*.svg` | The simplified bear for 32 px and below |
| `logo/logo-horizontal*.svg` | The bear with the name beside it |
| `logo/logo-stacked*.svg` | The bear with the name below it |
| `logo/app-icon.svg` | App icon, a 1024 square on honey |
| `logo/app-icon-maskable.svg` | The same with a smaller bear, for Android, which cuts it to a shape of its own |
| `logo/favicon.svg` | Browser tab icon |
| `logo/png/` | Ready-made PNG exports |
| `tokens.json` | Colours, corner radius and typeface of the default theme |
| `tools/` | The script that builds the logo files |

The SVG files have no fixed size and contain only shapes: the name is drawn as outlines, so no font is needed to show them.

## Logo

The logo is a bear that is also a receipt: its lower edge is torn like paper coming out of a till.

### Rules

- **The torn lower edge is always visible.** Never crop it, cover it or let it run off a screen or a page. It is what makes this bear ours.
- **Clear space:** leave a quarter of the bear's width free on every side. The same distance applies around the logo with the name.
- **Proportions and colours:** never stretch, tilt, redraw or recolour the logo. Use the files in this folder as they are.

### Which file on which ground

| Ground | Bear | Small bear | With the name |
|---|---|---|---|
| Paper and white | `mark.svg` | `mark-small.svg` | `logo-horizontal.svg`, `logo-stacked.svg` |
| Comb | `mark-on-comb.svg` | `mark-small.svg` | None |
| Honey | `mark-on-honey.svg` | `mark-small-on-honey.svg` | `logo-horizontal-on-honey.svg`, `logo-stacked-on-honey.svg` |
| Bark and other dark grounds | `mark-dark.svg` | `mark-small-dark.svg` | `logo-horizontal-dark.svg`, `logo-stacked-dark.svg` |
| One colour, bark, on paper and white | None | None | `logo-horizontal-bark.svg` |
| One colour on a light ground | `mark-black.svg` | `mark-small-black.svg` | `logo-horizontal-black.svg`, `logo-stacked-black.svg` |
| One colour on bilberry or another strong colour | `mark-white.svg` | `mark-small-white.svg` | `logo-horizontal-white.svg`, `logo-stacked-white.svg` |

- The colour bear is bark. On paper and white its face and its inner ears are honey. On comb its face is paper and its inner ears are honey. On honey its face is paper and its inner ears turn to a darker honey, `#C98A1E`, so that they stay visible.
- On dark grounds the whole bear is honey and its eyes and muzzle let the ground show through. Never put the bark bear on a dark colour.
- The small bear has no inner ears and no mouth. Its face is honey on paper, white and comb, and paper on honey.
- `logo-horizontal-bark.svg` is the logo for documents that are printed, such as the PDF of a report. It is bark only, with no honey, and the paper shows through its face and its inner ears.
- The other one-colour files are for stamps, engraving, single-colour print and grounds where the brand colours do not work.

### Sizes

| Size on screen | Use |
|---|---|
| 16 to 32 px | Small bear. 16 px is the minimum. |
| Above 32 px | Full bear |
| Logo with the name | At least 34 px high. Below that, show the small bear alone. |

`favicon.svg` is the small bear for browser tabs: bark with a honey face on light tabs, honey on dark tabs, following the browser's colour scheme. Use it only as a tab icon. `app-icon.svg` has square corners because each platform cuts its own shape; the bear takes 74% of the side. In `app-icon-maskable.svg` it takes 64%, so that the torn edge stays whole even when a phone cuts the icon to a circle.

### PNG exports

| File | Size | Content |
|---|---|---|
| `png/mark-512.png` | 512 × 512 | Colour bear, transparent |
| `png/logo-horizontal-1200.png` | 1200 × 257 | Colour logo, transparent |
| `png/app-icon-1024.png` | 1024 × 1024 | App icon on honey |
| `png/app-icon-512.png`, `png/app-icon-192.png` | 512 × 512, 192 × 192 | App icon on honey |
| `png/app-icon-maskable-512.png` | 512 × 512 | App icon on honey, with the smaller bear |
| `png/apple-touch-icon-180.png` | 180 × 180 | App icon on honey |
| `png/favicon-32.png`, `png/favicon-48.png` | 32 × 32, 48 × 48 | Small bear, transparent |

Prefer the SVG files wherever they are supported. `apps/web/public/icons` holds copies of the app icons, for the home screen of a phone: after a change, copy them there again.

## Colour

Five colours carry the brand.

| Name | Value | Use |
|---|---|---|
| Honey | `#FFC53D` | The brand: large fields, the app icon |
| Bark | `#2A1710` | Text, the main button, the bear |
| Bilberry | `#4A3AA7` | Links, focus, selection |
| Comb | `#FFF1C9` | Quiet panels |
| Paper | `#FFFFFF` | Working screens |

Text on honey and on comb is bark (contrast 10.8 and 15.2). Text on bilberry is paper (8.5). Never set paper text on honey (1.5).

### Theme colours

`tokens.json` holds the colours of the light and the dark theme. Screens take every colour from these tokens and never hard-code a value.

The light theme is the default, whatever the device is set to. Dark and "same as the device" are a person's choice, made with the appearance switch and remembered on their device.

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#FFFFFF` | `#1B0F0A` | Page ground |
| `panel` | `#FFF9EA` | `#2A1710` | Side panels and cards |
| `text` | `#2A1710` | `#FFF6E0` | Main text |
| `textMuted` | `#6B5247` | `#CDB9A5` | Secondary text |
| `border` | `#EADFCB` | `#4A3328` | Lines between rows and areas |
| `highlight` | `#FFF1C9` | `#3A2418` | Quiet grounds: the selected row, the current page, what the pointer is on, neutral marks |
| `primary` | `#2A1710` | `#FFC53D` | Main button |
| `onPrimary` | `#FFFFFF` | `#2A1710` | Text on the main button |
| `link` | `#4A3AA7` | `#BDB3FA` | Links and focus ring |
| `success`, `successBackground` | `#1E6B45`, `#DDF1E5` | `#86D6A9`, `#173B28` | Approved |
| `warning`, `warningBackground` | `#855200`, `#FFEFC2` | `#FFD166`, `#47330A` | To check |
| `danger`, `dangerBackground` | `#B3261E`, `#FBE3E0` | `#FFA398`, `#4D1A15` | Refused or failed |

`radius` is 18: the corner radius, in pixels, of cards and panels. Buttons and status labels are fully rounded.

### Contrast

Every pair of text and ground reaches at least 4.5, the WCAG AA level for normal text. The ratios below are computed from `tokens.json` with the WCAG formula and rounded down.

Light theme:

| Use | Tokens | Colours | Contrast |
|---|---|---|---|
| Main text | `text` on `background` | `#2A1710` on `#FFFFFF` | 17.0 |
| Main text on a panel | `text` on `panel` | `#2A1710` on `#FFF9EA` | 16.2 |
| Secondary text | `textMuted` on `background` | `#6B5247` on `#FFFFFF` | 7.1 |
| Secondary text on a panel | `textMuted` on `panel` | `#6B5247` on `#FFF9EA` | 6.8 |
| Main button | `onPrimary` on `primary` | `#FFFFFF` on `#2A1710` | 17.0 |
| Links and focus | `link` on `background` | `#4A3AA7` on `#FFFFFF` | 8.5 |
| Links on a panel | `link` on `panel` | `#4A3AA7` on `#FFF9EA` | 8.1 |
| Main text on a quiet ground | `text` on `highlight` | `#2A1710` on `#FFF1C9` | 15.2 |
| Secondary text on a quiet ground | `textMuted` on `highlight` | `#6B5247` on `#FFF1C9` | 6.3 |
| Links on a quiet ground | `link` on `highlight` | `#4A3AA7` on `#FFF1C9` | 7.6 |
| Approved | `success` on `successBackground` | `#1E6B45` on `#DDF1E5` | 5.4 |
| To check | `warning` on `warningBackground` | `#855200` on `#FFEFC2` | 5.7 |
| Refused or failed | `danger` on `dangerBackground` | `#B3261E` on `#FBE3E0` | 5.3 |

Dark theme:

| Use | Tokens | Colours | Contrast |
|---|---|---|---|
| Main text | `text` on `background` | `#FFF6E0` on `#1B0F0A` | 17.4 |
| Main text on a panel | `text` on `panel` | `#FFF6E0` on `#2A1710` | 15.8 |
| Secondary text | `textMuted` on `background` | `#CDB9A5` on `#1B0F0A` | 9.8 |
| Secondary text on a panel | `textMuted` on `panel` | `#CDB9A5` on `#2A1710` | 9.0 |
| Main button | `onPrimary` on `primary` | `#2A1710` on `#FFC53D` | 10.8 |
| Links and focus | `link` on `background` | `#BDB3FA` on `#1B0F0A` | 9.8 |
| Links on a panel | `link` on `panel` | `#BDB3FA` on `#2A1710` | 8.9 |
| Main text on a quiet ground | `text` on `highlight` | `#FFF6E0` on `#3A2418` | 13.4 |
| Secondary text on a quiet ground | `textMuted` on `highlight` | `#CDB9A5` on `#3A2418` | 7.6 |
| Links on a quiet ground | `link` on `highlight` | `#BDB3FA` on `#3A2418` | 7.6 |
| Approved | `success` on `successBackground` | `#86D6A9` on `#173B28` | 7.2 |
| To check | `warning` on `warningBackground` | `#FFD166` on `#47330A` | 8.3 |
| Refused or failed | `danger` on `dangerBackground` | `#FFA398` on `#4D1A15` | 7.4 |

A status colour is only used on its own background. `border` separates areas and is too light to be the only sign of a field or a button: give those a `text` outline or a filled ground. Never rely on colour alone: a status always has a word, and an icon where there is room.

## Typography

One typeface everywhere: [Gabarito](https://fonts.google.com/specimen/Gabarito), under the SIL Open Font License, in regular (400), medium (500) and bold (700). The font files are not in this repository: the applications bundle them from a package.

| Style | Size | Weight |
|---|---|---|
| Page title | 40 px | Bold |
| Amount | 38 px | Bold |
| Section title | 28 px | Bold |
| Card title | 20 px | Bold |
| Button | 17 px | Bold |
| Body | 16 px | Regular |
| Small text | 14 px | Regular |

- Titles: line height 1.1, letter spacing -0.015em.
- Body text: line height 1.45 to 1.5.
- Medium is for labels that need a little weight: row titles, status labels, table headings.
- Amounts use figures of equal width (`font-variant-numeric: tabular-nums`) and are right-aligned in tables, so columns line up.

## Icons

- Drawn on a 24 px grid with a 2 px line, round ends and round corners, no fill.
- An icon takes the colour of the text beside it, or a status colour.
- Always paired with a word, except in the smallest tool buttons, which then carry an accessible name.
- The set: receipt, photo, train, meal, hotel, mileage, submit, approve, refuse, waiting, export, bank, people, rules, security, search, offline, warning. New icons follow the same grid and line.

## Bear illustrations

Four scenes show the bear with a mood. Each one answers a precise moment and comes with a title, one sentence and one button. They are drawn with the logo's shapes and are not in this folder yet.

| Scene | Picture | Ground | When |
|---|---|---|---|
| Empty | Sleeping bear above an empty tray | Comb | A list has nothing in it yet, for example no expenses |
| Approved | Happy bear with a check mark | Honey | Something the person was waiting for went well, for example a report was approved |
| Error | Worried bear beside a receipt torn in two | Soft red, `#F4B9AE` | An action failed and the person has to do something, for example a file is too large |
| Offline | Honey bear above an unplugged cable | Bark | There is no network; say what is saved and what will happen when it returns |

A company can hide the bear and the illustrations: a screen must still make sense without them.

## Motion

The bear moves when something real has happened. Working screens stay still.

| Animation | What happens | Duration |
|---|---|---|
| Print | The bear comes out like a receipt when the app opens. Once per launch. | 2.4 s, in 14 steps |
| Stamp | An approval lands on the report. The amount never moves. | 0.45 s |
| Nod | The bear confirms that a report was sent. Two nods, then still. | 1.2 s per nod |

**Reduced motion:** when a person asks their device to reduce motion, no animation plays and only its final frame is shown.

No animation loops.

## Tone of voice

Clear, brief, on your side. Four rules:

| Rule | Write | Do not write |
|---|---|---|
| Say what happened, then what to do. | The file is larger than 20 MB. Choose a smaller one. | Oops! Something went wrong. |
| Name the action on the button. | Submit report | OK |
| Give the amount and the next step. | CHF 371.50 will be in the next payment batch. | Your request has been processed. |
| Keep jokes away from money and errors. | Mia sent the report back: the hotel invoice is missing. | Un-bear-able! Your report was refused. |

Reimbear has four interface languages: English, French, German and Italian. Every text exists in all four. French, German and Italian use the formal address.

| Language | Address | Example |
|---|---|---|
| English | you | Your manager has approved your report. |
| French | “vous” | Votre responsable a approuvé votre note de frais. |
| German | “Sie” | Ihre Führungskraft hat Ihre Spesenabrechnung genehmigt. |
| Italian | “Lei” | Il Suo responsabile ha approvato la Sua nota spese. |

## Email and PDF

Email:

- A paper card about 560 px wide, with a honey band at the top that carries `logo-horizontal-on-honey.svg`.
- One title that says what happened, one or two sentences, then the amount in a comb panel and a single bark button.
- The footer, in secondary text, says who sent the message and where to change which emails are received.
- Many email programs show neither web fonts nor SVG: name a system sans-serif as the fallback and send the logo as a PNG made from the SVG file.

PDF:

- Paper ground and no colour fields, so that it prints well. `logo-horizontal-bark.svg` top left, the company's name top right.
- The report title, who submitted it, the dates and who approved it.
- A table of expenses with the date, the VAT rate, the VAT and the amount; amounts right-aligned in figures of equal width; the total in bold.
- A footer with the page number.

A company can replace the logo, the colours and the footer of its emails and PDFs with its own.

## Do and do not

Do:

- Leave a quarter of the bear's width clear on every side.
- Keep the torn edge complete.
- Use the honey bear on dark backgrounds.
- Use the small bear at 32 px and below.

Do not:

- Do not crop or cover the torn edge.
- Do not stretch or tilt the bear.
- Do not put the bark bear on a dark colour.
