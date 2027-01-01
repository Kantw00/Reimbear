# Monthly accounting rates of the euro of the European Commission (InforEuro)

Downloaded on 2026-12-26. The European Commission allows reuse when the source is named.

The layout of the files is that of our formatter.

- `2026-12.json`: https://ec.europa.eu/budg/inforeuro/api/public/monthly-rates?year=2026&month=12, ten rows of 152.
- `2026-12-all.json`: the same file, downloaded on 2027-01-01, all 152 rows with their code and value only, by code.
- `2020-07.json`: the same address with year=2020&month=7, 6 rows of 157. The one of `VEF` has more digits than we can hold.
- `not-published.json`: the answer for a month to come (June 2027), which has the status 500, whole.
