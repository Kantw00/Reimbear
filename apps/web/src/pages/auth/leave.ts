/** Goes to a page of another site, such as an identity provider. */
export function leaveFor(address: string): void {
  window.location.assign(address)
}
