import { stopAll } from './support/leftovers.ts'

/**
 * Stops what the global setup started. It is a file of its own because Playwright calls it for every run that ends,
 * also one that was stopped in the middle of the setup, which then has nothing to return.
 */
export default stopAll
