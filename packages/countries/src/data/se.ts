import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate is published as 25 SEK for 10 km, for the employee's own car.
export const SE: CountryRules = {
  country: 'SE',
  vat: [{ from: '2024-01-01', value: { standard: 2500, reduced: [1200, 600] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'SEK', '2.50')],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 7,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://www.skatteverket.se/foretag/moms/saljavarorochtjanster/momssatserochundantagfranmoms.4.58d555751259e4d66168000409.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/sweden/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/privat/skatter/beloppochprocent/2024',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/privat/skatter/beloppochprocent/2025',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/privat/skatter/beloppochprocent/2026',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/privat/skatter/beloppochprocent/2027',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/foretag/arbetsgivare/lonochersattning/traktamenteochbilersattning',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.skatteverket.se/download/18.3129d65419ef1497c062be0/1783057637102/traktamenten-och-andra-kostnadsersattningar-skv354-utgava-36%20uppdaterad%20260629.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://data.riksdagen.se/dokument/sfs-1999-1078.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
