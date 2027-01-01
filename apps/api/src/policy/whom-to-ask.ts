import type { Tx } from '../db/client.ts'
import { listPeople } from '../people/service.ts'

/** Who can help where a rule blocks, by name: the manager of the person, and the administrators by the alphabet. */
export type WhomToAsk = { manager: string | null; administrators: string[] }

/** Nobody is sent to themselves, and somebody who is both is named once, as the manager. */
export async function whomToAsk(tx: Tx, userId: string): Promise<WhomToAsk> {
  const people = await listPeople(tx)
  const managerId = people.find((each) => each.userId === userId)?.managerId ?? null
  const administrators = people.filter(
    (each) => each.roles.includes('admin') && each.userId !== userId && each.userId !== managerId,
  )
  return {
    manager: people.find((each) => each.userId === managerId)?.name ?? null,
    administrators: administrators.map(({ name }) => name),
  }
}
