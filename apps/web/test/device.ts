import { vi } from 'vitest'

const { resolvedOptions } = Intl.DateTimeFormat.prototype

/**
 * What the browser says of the device: its language, and its time zone if it has one. Without this, a test that looks at
 * them would depend on the computer that runs it. `vi.restoreAllMocks()` takes it back.
 */
export function deviceIs(language: string, timeZone: string | undefined): void {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...resolvedOptions.call(this), timeZone: timeZone as string }
  })
}

/** Runs as in a browser that does not know the time zones of a country, as older ones do not. */
export function withoutZonesOfCountries<Result>(run: () => Result): Result {
  const known = Object.getOwnPropertyDescriptor(Intl.Locale.prototype, 'getTimeZones')
  Reflect.deleteProperty(Intl.Locale.prototype, 'getTimeZones')
  try {
    return run()
  } finally {
    if (known) Object.defineProperty(Intl.Locale.prototype, 'getTimeZones', known)
  }
}
