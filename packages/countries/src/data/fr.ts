import { scale } from '../option.ts'
import type { CountryRules } from '../types.ts'

// VAT of the mainland: Corsica and the overseas departments have other rates.
// The scale is that of the 2026 tax return, for the kilometres of 2025, unchanged since. It counts the kilometres of the
// calendar year. Its last band is not continuous with the one before, and that is how it is published. Tolls and parking
// come on top.
export const FR: CountryRules = {
  country: 'FR',
  vat: [{ from: '2024-01-01', value: { standard: 2000, reduced: [1000, 550, 210] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        scale('car', '3-cv-or-less', 'EUR', [
          [5000, '0.529', '0'],
          [20000, '0.316', '1065'],
          [null, '0.370', '0'],
        ]),
        scale('car', '4-cv', 'EUR', [
          [5000, '0.606', '0'],
          [20000, '0.340', '1330'],
          [null, '0.407', '0'],
        ]),
        scale('car', '5-cv', 'EUR', [
          [5000, '0.636', '0'],
          [20000, '0.357', '1395'],
          [null, '0.427', '0'],
        ]),
        scale('car', '6-cv', 'EUR', [
          [5000, '0.665', '0'],
          [20000, '0.374', '1457'],
          [null, '0.447', '0'],
        ]),
        scale('car', '7-cv-or-more', 'EUR', [
          [5000, '0.697', '0'],
          [20000, '0.394', '1515'],
          [null, '0.470', '0'],
        ]),
        scale('motorcycle', '1-to-2-cv', 'EUR', [
          [3000, '0.395', '0'],
          [6000, '0.099', '891'],
          [null, '0.248', '0'],
        ]),
        scale('motorcycle', '3-to-5-cv', 'EUR', [
          [3000, '0.468', '0'],
          [6000, '0.082', '1158'],
          [null, '0.275', '0'],
        ]),
        scale('motorcycle', 'over-5-cv', 'EUR', [
          [3000, '0.606', '0'],
          [6000, '0.079', '1583'],
          [null, '0.343', '0'],
        ]),
        scale('moped', null, 'EUR', [
          [3000, '0.315', '0'],
          [6000, '0.079', '711'],
          [null, '0.198', '0'],
        ]),
      ],
    },
  ],
  electricSupplementPercent: [{ from: '2024-01-01', value: 20 }],
  retentionYears: 10,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://entreprendre.service-public.gouv.fr/vosdroits/F23567',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.service-public.gouv.fr/particuliers/actualites/A14686',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://bofip.impots.gouv.fr/bofip/2185-PGP.html/identifiant=BOI-BAREME-000001-20230720',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://entreprendre.service-public.gouv.fr/vosdroits/F10029',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://bpifrance-creation.fr/encyclopedie/gerer-lentreprise/gestion-commerciale-administrative-documentaire/duree-conservation',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
