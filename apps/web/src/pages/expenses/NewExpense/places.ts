import { COUNTRIES, isCountryCode, type RegionalLocale } from '@reimbear/core'

/**
 * The currency that the shops of each country and territory print, from list one of ISO 4217, published on 2026-09-17:
 * https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html
 * It only proposes: the person chooses any other one.
 */
const CURRENCY_OF = new Map(
  `AD EUR,AE AED,AF AFN,AG XCD,AI XCD,AL ALL,AM AMD,AO AOA,AR ARS,AS USD,AT EUR,AU AUD,AW AWG,AX EUR,AZ AZN,BA BAM,
  BB BBD,BD BDT,BE EUR,BF XOF,BG EUR,BH BHD,BI BIF,BJ XOF,BL EUR,BM BMD,BN BND,BO BOB,BQ USD,BR BRL,BS BSD,BT BTN,
  BW BWP,BY BYN,BZ BZD,CA CAD,CC AUD,CD CDF,CF XAF,CG XAF,CH CHF,CI XOF,CK NZD,CL CLP,CM XAF,CN CNY,CO COP,CR CRC,
  CU CUP,CV CVE,CW XCG,CX AUD,CY EUR,CZ CZK,DE EUR,DJ DJF,DK DKK,DM XCD,DO DOP,DZ DZD,EC USD,EE EUR,EG EGP,EH MAD,
  ER ERN,ES EUR,ET ETB,FI EUR,FJ FJD,FK FKP,FM USD,FO DKK,FR EUR,GA XAF,GB GBP,GD XCD,GE GEL,GF EUR,GG GBP,GH GHS,
  GI GIP,GL DKK,GM GMD,GN GNF,GP EUR,GQ XAF,GR EUR,GT GTQ,GU USD,GW XOF,GY GYD,HK HKD,HN HNL,HR EUR,HT HTG,HU HUF,
  ID IDR,IE EUR,IL ILS,IM GBP,IN INR,IO USD,IQ IQD,IR IRR,IS ISK,IT EUR,JE GBP,JM JMD,JO JOD,JP JPY,KE KES,KG KGS,
  KH KHR,KI AUD,KM KMF,KN XCD,KP KPW,KR KRW,KW KWD,KY KYD,KZ KZT,LA LAK,LB LBP,LC XCD,LI CHF,LK LKR,LR LRD,LS LSL,
  LT EUR,LU EUR,LV EUR,LY LYD,MA MAD,MC EUR,MD MDL,ME EUR,MF EUR,MG MGA,MH USD,MK MKD,ML XOF,MM MMK,MN MNT,MO MOP,
  MP USD,MQ EUR,MR MRU,MS XCD,MT EUR,MU MUR,MV MVR,MW MWK,MX MXN,MY MYR,MZ MZN,NA NAD,NC XPF,NE XOF,NF AUD,NG NGN,
  NI NIO,NL EUR,NO NOK,NP NPR,NR AUD,NU NZD,NZ NZD,OM OMR,PA PAB,PE PEN,PF XPF,PG PGK,PH PHP,PK PKR,PL PLN,PM EUR,
  PN NZD,PR USD,PS ILS,PT EUR,PW USD,PY PYG,QA QAR,RE EUR,RO RON,RS RSD,RU RUB,RW RWF,SA SAR,SB SBD,SC SCR,SD SDG,
  SE SEK,SG SGD,SH SHP,SI EUR,SJ NOK,SK EUR,SL SLE,SM EUR,SN XOF,SO SOS,SR SRD,SS SSP,ST STN,SV USD,SX XCG,SY SYP,
  SZ SZL,TC USD,TD XAF,TG XOF,TH THB,TJ TJS,TK NZD,TL USD,TM TMT,TN TND,TO TOP,TR TRY,TT TTD,TV AUD,TW TWD,TZ TZS,
  UA UAH,UG UGX,US USD,UY UYU,UZ UZS,VA EUR,VC XCD,VE VES,VG USD,VI USD,VN VND,VU VUV,WF XPF,WS WST,YE YER,YT EUR,
  ZA ZAR,ZM ZMW,ZW ZWG`
    .split(',')
    .map((pair) => pair.trim().split(' ') as [country: string, currency: string]),
)

/** The currency to propose for a purchase in a country, or null where there is no shop. */
export function currencyOf(country: string): string | null {
  return CURRENCY_OF.get(country) ?? null
}

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const COUNTRY_CODES = LETTERS.flatMap((one) => LETTERS.map((other) => one + other)).filter(isCountryCode)

type Named = { code: string; name: string }

/** Every country, by its name in the language. */
export function countriesIn(locale: RegionalLocale): Named[] {
  const names = new Intl.DisplayNames(locale, { type: 'region' })
  const { compare } = new Intl.Collator(locale)
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => compare(a.name, b.name))
}

/** Every currency that a shop somewhere prints, by its code. */
export function currenciesIn(locale: RegionalLocale): Named[] {
  const names = new Intl.DisplayNames(locale, { type: 'currency' })
  const codes = new Set<string>([...CURRENCY_OF.values(), ...Object.values(COUNTRIES)])
  return [...codes].sort().map((code) => {
    const name = names.of(code)
    // A browser that does not know a new currency gives its code back.
    return { code, name: name === undefined || name === code ? code : `${code}, ${name}` }
  })
}
