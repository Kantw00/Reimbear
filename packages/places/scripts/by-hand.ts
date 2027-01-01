/*
 * What the sources lack or say otherwise than people do. Each city is named by its identifier and by its name in
 * GeoNames, and the script stops when the two no longer belong together.
 */
type City = readonly [id: string, name: string]

/**
 * Airports that OurAirports puts in a village or in a smaller town than the one they are for, and those that it names
 * after a large city too, although they are for another one.
 */
export const AIRPORT_CITIES: Record<string, City> = {
  ADB: ['311046', 'İzmir'],
  AIP: ['1268782', 'Jalandhar'],
  BGY: ['3182164', 'Bergamo'],
  BJV: ['320995', 'Bodrum'],
  BJX: ['3998655', 'León de los Aldama'],
  // One airport of three cities in two countries. Its other two codes are below.
  BSL: ['2661604', 'Basel'],
  CCS: ['3646738', 'Caracas'],
  CGY: ['1721080', 'Cagayan de Oro'],
  CQW: ['12110889', 'Wulong'],
  DJJ: ['2082600', 'Jayapura'],
  EBB: ['232422', 'Kampala'],
  EDO: ['315985', 'Edremit'],
  EVE: ['3153823', 'Harstad'],
  EWR: ['5128581', 'New York City'],
  FAE: ['2611396', 'Tórshavn'],
  GWD: ['1177446', 'Gwadar'],
  HWR: ['1264728', 'Ludhiana'],
  IAR: ['468902', 'Yaroslavl'],
  // The seat of Lancang.
  JMJ: ['1280574', 'Menglang'],
  JNH: ['1805953', 'Jiaxing'],
  LCX: ['1804106', 'Liancheng'],
  LEJ: ['2879139', 'Leipzig'],
  LNL: ['1815188', 'Chengxian Chengguanzhen'],
  LZG: ['1816924', 'Langzhong'],
  MRU: ['934154', 'Port Louis'],
  NGO: ['1856057', 'Nagoya'],
  NRT: ['1850147', 'Tokyo'],
  OSR: ['3068799', 'Ostrava'],
  OVD: ['3114711', 'Oviedo'],
  PSO: ['3672778', 'Pasto'],
  PTY: ['3703443', 'Panama City'],
  RDO: ['760778', 'Radom'],
  RFD: ['4907959', 'Rockford'],
  RMU: ['2513416', 'Murcia'],
  RUN: ['935264', 'Saint-Denis'],
  SHO: ['934995', 'Manzini'],
  SPX: ['360630', 'Cairo'],
  TQO: ['3515040', 'Tulum'],
  VTZ: ['1253102', 'Visakhapatnam'],
  WGN: ['1791272', 'Wugang'],
  WHA: ['1791236', 'Wuhu'],
  WUS: ['1922014', 'Wuyishan'],
}

/** Codes of three letters that OurAirports does not have: those of a whole city, and other ones of an airport. */
export const CITY_CODES: Record<string, City> = {
  BAK: ['587084', 'Baku'],
  BHZ: ['3470127', 'Belo Horizonte'],
  BJS: ['1816670', 'Beijing'],
  BUE: ['3435910', 'Buenos Aires'],
  BUH: ['683506', 'Bucharest'],
  CHI: ['4887398', 'Chicago'],
  DTT: ['4990729', 'Detroit'],
  EAP: ['2661604', 'Basel'],
  IEV: ['703448', 'Kyiv'],
  JKT: ['1642911', 'Jakarta'],
  LON: ['2643743', 'London'],
  MIL: ['3173435', 'Milan'],
  MLH: ['2991214', 'Mulhouse'],
  MOW: ['524901', 'Moscow'],
  NYC: ['5128581', 'New York City'],
  OSA: ['1853909', 'Osaka'],
  PAR: ['2988507', 'Paris'],
  REK: ['3413829', 'Reykjavík'],
  RIO: ['3451190', 'Rio de Janeiro'],
  ROM: ['3169070', 'Rome'],
  SAO: ['3448439', 'São Paulo'],
  SEL: ['1835848', 'Seoul'],
  SPK: ['2128295', 'Sapporo'],
  STO: ['2673730', 'Stockholm'],
  TCI: ['2511174', 'Santa Cruz de Tenerife'],
  TYO: ['1850147', 'Tokyo'],
  WAS: ['4140963', 'Washington'],
  YEA: ['5946768', 'Edmonton'],
  YMQ: ['6077243', 'Montréal'],
  YTO: ['6167865', 'Toronto'],
}

/** Those that people type. GeoNames has many more, most of which nobody knows. */
export const ABBREVIATIONS: Record<string, City> = {
  BXL: ['2800866', 'Brussels'],
  CDMX: ['3530597', 'Mexico City'],
  DC: ['4140963', 'Washington'],
  FFM: ['2925533', 'Frankfurt am Main'],
  HCMC: ['1566083', 'Ho Chi Minh City'],
  HK: ['1819729', 'Hong Kong'],
  KL: ['1735161', 'Kuala Lumpur'],
  LA: ['5368361', 'Los Angeles'],
  NY: ['5128581', 'New York City'],
  SF: ['5391959', 'San Francisco'],
}

type Names = Partial<Record<'en' | 'fr' | 'de' | 'it', string>>

/** Names that are shown in place of those of GeoNames. */
export const NAMES: readonly { city: City; names: Names }[] = [
  { city: ['5128581', 'New York City'], names: { de: 'New York' } },
  { city: ['5133273', 'Queens'], names: { en: 'Queens' } },
  { city: ['1816670', 'Beijing'], names: { de: 'Peking' } },
  { city: ['3081368', 'Wrocław'], names: { de: 'Breslau' } },
  { city: ['3110044', 'Donostia / San Sebastián'], names: { en: 'San Sebastián', de: 'San Sebastián' } },
  { city: ['3991164', 'Santiago de Querétaro'], names: { en: 'Querétaro' } },
  { city: ['3521081', 'Puebla'], names: { en: 'Puebla' } },
  { city: ['1259229', 'Pune'], names: { it: 'Pune' } },
  { city: ['728193', 'Plovdiv'], names: { it: 'Plovdiv' } },
  { city: ['2925535', 'Frankfurt (Oder)'], names: { en: 'Frankfurt (Oder)', de: 'Frankfurt (Oder)' } },
  { city: ['2911522', 'Halle (Saale)'], names: { en: 'Halle (Saale)', fr: 'Halle', de: 'Halle (Saale)' } },
]

/** Names that people type and that GeoNames has without a language, beside many that nobody types. */
export const OTHER_NAMES: readonly { city: City; names: readonly string[] }[] = [
  { city: ['2661604', 'Basel'], names: ['Basle'] },
  { city: ['616052', 'Yerevan'], names: ['Eriwan', 'Erivan'] },
]

/**
 * What the letter of the German Finance Ministry names as a region: the cities of the list that lie in it, by the
 * districts and regions of GeoNames.
 */
export const REGIONS: Record<string, { country: string; regions?: readonly string[]; districts?: readonly string[] }> =
  {
    // The departments 77, 78 and 91 to 95.
    'paris-region': { country: 'FR', districts: ['77', '78', '91', '92', '93', '94', '95'] },
    'canary-islands': { country: 'ES', regions: ['53'] },
  }
