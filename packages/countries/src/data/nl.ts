import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate is the same for every private vehicle. The rate of 2026 was decided in May 2026 for the whole year.
export const NL: CountryRules = {
  country: 'NL',
  vat: [{ from: '2024-01-01', value: { standard: 2100, reduced: [900] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [
        rate('car', null, 'EUR', '0.23'),
        rate('motorcycle', null, 'EUR', '0.23'),
        rate('moped', null, 'EUR', '0.23'),
        rate('bicycle', null, 'EUR', '0.23'),
      ],
    },
    {
      from: '2026-01-01',
      value: [
        rate('car', null, 'EUR', '0.25'),
        rate('motorcycle', null, 'EUR', '0.25'),
        rate('moped', null, 'EUR', '0.25'),
        rate('bicycle', null, 'EUR', '0.25'),
      ],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 7,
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
      url: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/tarieven_en_vrijstellingen/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/berichten/nieuws/verhoging-onbelaste-kilometervergoeding-hoe-verwerkt-u-dit-in-de-loonaangifte',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.salarisvanmorgen.nl/2023/09/19/onbelaste-reiskostenvergoeding-naar-e-023-per-km-per-2024/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.rijksoverheid.nl/vraag-en-antwoord/inkomstenbelasting/wat-is-de-maximale-kilometervergoeding-die-ik-van-mijn-werkgever-kan-ontvangen',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/ondernemen/administratie/hoelang-moet-u-gegevens-bewaren',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.wolterskluwer.com/nl-nl/expert-insights/fiscale-bewaarplicht-7-punten-waar-je-niet-omheen-kunt',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
