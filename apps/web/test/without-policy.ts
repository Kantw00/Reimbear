import { NO_FACTS } from '@reimbear/core'

/** What an expense has of the policy in a company that has none. */
export const WITHOUT_POLICY = { ...NO_FACTS, policy: null, ask: null }
