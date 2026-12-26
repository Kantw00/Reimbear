import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// The mileage rate is free of tax for a private car, all costs included.
export const HR: CountryRules = {
  country: 'HR',
  vat: [{ from: '2024-01-01', value: { standard: 2500, reduced: [1300, 500] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'EUR', '0.50')],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 11,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://www.zakon.hr/z/1455/Zakon-o-porezu-na-dodanu-vrijednost',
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
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxfoundation.org/data/all/eu/value-added-tax-2024-vat-rates-europe/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.zakon.hr/c/podzakonski-propis/60043/pravilnik-o-porezu-na-dohodak',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://vlada.gov.hr/UserDocsImages/Vijesti/2023/Studeni/07%20studenog/Neoporezivi%20primici%20od%201.%20sije%C4%8Dnja%202024..pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://porezna-uprava.gov.hr/hr/neoporezive-naknade-potpore-darovi-nagrade-dnevnice-dodaci-otpremnine-i-drugi-primici-koji-se-ne-smatraju-dohotkom-od-nesamostalnog-rada/4680',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.rrif.hr/I_SVOTE_NAKNADA_TROSKOVA_POTPORA_I_NAGRADA_KOJE_SE-24441C.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2024_07_85_1474.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://narodne-novine.nn.hr/clanci/sluzbeni/full/2025_12_151_2254.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.zakon.hr/z/118/Zakon-o-ra%C4%8Dunovodstvu',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
