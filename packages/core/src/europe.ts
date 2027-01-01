/**
 * Where a flight is never long, whatever its distance: the European Union, the rest of the European Economic Area,
 * Switzerland, the United Kingdom, and the small states and territories that lie between them.
 *
 * It is not `COUNTRIES`, to which a country is added for its rules, wherever it lies. The regions overseas have codes of
 * their own, such as RE for Réunion, and are outside. The Canary Islands, Madeira and the Azores have none, and are
 * inside.
 */
const EUROPE: ReadonlySet<string> = new Set(
  [
    'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK',
    // Åland belongs to Finland and to the Union, under a code of its own.
    'AX',
    'IS LI NO CH GB',
    'AD GG GI IM JE MC SM VA',
  ].flatMap((line) => line.split(' ')),
)

/** Tells whether a flight between two such countries is one within Europe. The code is that of ISO 3166-1. */
export const isInEurope = (country: string): boolean => EUROPE.has(country)
