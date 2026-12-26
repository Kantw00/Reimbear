import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

const WITHOUT_FUEL = { includesFuel: false }
// Each decree names the year it is for.
const FOR_2027 = { ...WITHOUT_FUEL, knownUntil: '2027-12-31' }

// The mileage rates are a legal minimum, and the fuel used is owed on top of them. With a trailer the rate is at least
// 15% higher, which the rule cannot say.
// The Accounting Act asks for 5 years, but section 35 of the VAT Act asks for 10 for every document with VAT, received
// ones included. A receipt is such a document, so the longer period holds.
export const CZ: CountryRules = {
  country: 'CZ',
  vat: [{ from: '2024-01-01', value: { standard: 2100, reduced: [1200] } }],
  mileage: [
    {
      from: '2024-01-01',
      value: [rate('car', null, 'CZK', '5.60', WITHOUT_FUEL), rate('motorcycle', null, 'CZK', '1.50', WITHOUT_FUEL)],
    },
    {
      from: '2025-01-01',
      value: [rate('car', null, 'CZK', '5.80', WITHOUT_FUEL), rate('motorcycle', null, 'CZK', '1.60', WITHOUT_FUEL)],
    },
    {
      from: '2026-01-01',
      value: [rate('car', null, 'CZK', '5.90', WITHOUT_FUEL), rate('motorcycle', null, 'CZK', '1.60', WITHOUT_FUEL)],
    },
    {
      from: '2027-01-01',
      value: [rate('car', null, 'CZK', '6.00', FOR_2027), rate('motorcycle', null, 'CZK', '1.60', FOR_2027)],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 10,
  checked: false,
  sources: [
    {
      topic: 'vat',
      url: 'https://businesscenter.podnikatel.cz/pravo/zakony/dph/f2549353/',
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
    { topic: 'mileage', url: 'https://ppropo.mpsv.cz/vyhlaska_398_2023', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://www.epravo.cz/top/zakony/sbirka-zakonu/sb/2023/398?zalozka=text',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://ppropo.mpsv.cz/zakon_262_2006', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://epravo.cz/_dataPublic/sbirky/2024/Sb_2024_475_PZZ.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://ekonomickydenik.cz/vyhlaska-zvysila-nahrady-za-uzivani-osobnich-vozidel-i-jidel-na-cestach/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://ppropo.mpsv.cz/vyhlaska_573_2025', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'mileage',
      url: 'https://money.cz/novinky-a-tipy/mzdy-a-personalistika/sazby-pro-poskytovani-cestovnich-nahrad/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.epravo.cz/_dataPublic/sbirky/2026/Sb_2026_301_PZZ.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    { topic: 'mileage', url: 'https://norman.finance/cz/blog/cestovni-nahrady', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'retention',
      url: 'https://businesscenter.podnikatel.cz/pravo/zakony/dph/f4984644/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://businesscenter.podnikatel.cz/pravo/zakony/ucto/f1397060/',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://portal.pohoda.cz/dane-ucetnictvi-mzdy/ucetnictvi/jak-dlouho-musite-archivovat-firemni-dokumenty/',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
