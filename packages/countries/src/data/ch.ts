import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate is the most that the tax authorities accept for a private car. The rate known for a motorcycle is
// for federal staff only, and is left out.
export const CH: CountryRules = {
  country: 'CH',
  vat: [{ from: '2024-01-01', value: { standard: 810, reduced: [380, 260] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'CHF', '0.70')],
    },
    {
      from: '2026-01-01',
      value: [rate('car', null, 'CHF', '0.75')],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 10,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://www.estv.admin.ch/de/mwst-steuersaetze-schweiz',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://www.srf.ch/news/abstimmungssonntag-die-finanzierung-der-13-ahv-wird-von-volk-und-staenden-abgelehnt',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://res.cloudinary.com/adminch/image/private/s--ru95jfAn--/v1719842328/Bundespublikationen/172-220-111-31d.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.rsm.global/switzerland/de/news/berichterstattung-zum-schweizer-lohnausweis-2026-wichtigste-anpassungen',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.estv.admin.ch/dam/de/sd-web/afP1GDFr8gE3/dbst-form-lohna-wegleitung-2026-de.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.estv.admin.ch/dam/de/sd-web/AVMEjJmvl5AD/dbst-form-lohna-spesenreglement-2026-de.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.estv.admin.ch/de/newnsb/i9d9Li47RSVC8iyoqI46j',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.kmu.admin.ch/de/elektronische-aufbewahrung-der-geschaeftsbuecher',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.bdo.ch/de-ch/publikationen/aufbewahrungspflichten-und-aufbewahrungsfristen-von-geschaeftsunterlagen-in-der-schweiz',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
