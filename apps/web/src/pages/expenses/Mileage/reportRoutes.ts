import type { paths } from '@reimbear/api-types'

type Answer<Path extends keyof paths, Method extends keyof paths[Path]> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Body } } }
}
  ? Body
  : never

/** A draft that a trip can go into. One that is `single` came back alone: no other expense can join it. */
export type DraftReport = Answer<'/api/reports', 'get'>['reports'][number]

type Sent = Answer<'/api/expenses/submit', 'post'>['results'][number]

/** What became of an expense that was sent on its own. The request itself can be refused too, with a code of its own. */
export type SendResult = Pick<Sent, 'id' | 'reportId' | 'findings'> & { code: string | null }
