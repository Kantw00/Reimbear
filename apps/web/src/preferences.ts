/**
 * What a person chose on this device, such as their language. The browser can refuse access to its storage, for
 * example in private browsing: a choice then lasts for the visit only.
 */
export function readPreference(name: string): string | null {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}

/** Remembers a choice, or forgets it when the value is `null`. */
export function writePreference(name: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(name)
    else localStorage.setItem(name, value)
  } catch {
    // Nothing to do: the choice still applies to this visit.
  }
}
