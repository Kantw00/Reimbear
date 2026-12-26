/** What the browser refused to store, for example because the person blocks it: it then lasts until the page is left. */
const unstored = new Map<string, string>()

/** What this tab remembers until it is closed, such as the company that the person chose in it. */
export function readTab(name: string): string | null {
  try {
    return unstored.get(name) ?? sessionStorage.getItem(name)
  } catch {
    return null
  }
}

/** Remembers a value in this tab, or forgets it when the value is `null`. */
export function writeTab(name: string, value: string | null): void {
  unstored.delete(name)
  try {
    if (value === null) sessionStorage.removeItem(name)
    else sessionStorage.setItem(name, value)
  } catch {
    if (value !== null) unstored.set(name, value)
  }
}
