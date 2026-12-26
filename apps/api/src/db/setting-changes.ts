import { createHash, randomUUID } from 'node:crypto'
import { canonicalJson } from '../audit/canonical-json.ts'
import type { AuditLog } from '../audit/log.ts'
import type { Tx } from './client.ts'
import { settingChange } from './expense-schema.ts'
import { canonicalUuid } from './uuid.ts'

export type SettingArea = (typeof settingChange.$inferSelect)['area']

/**
 * Keeps the values of a setting before and after a change, in the transaction of the change. `null` stands for a
 * setting that did not exist, or that is gone.
 *
 * The activity log gets the event `settings.changed`, with the id of the row and the SHA-256 of what it holds, and no
 * value. As it records an event, it comes last in the transaction: see `AuditLog.recordEvent`.
 */
export async function recordSettingChange(
  tx: Tx,
  deps: { audit: AuditLog },
  change: {
    companyId: string
    actorId: string
    area: SettingArea
    targetId?: string
    before: unknown
    after: unknown
  },
): Promise<void> {
  const companyId = canonicalUuid(change.companyId, 'The company id')
  const actorId = canonicalUuid(change.actorId, 'The actor id')
  const row = {
    id: randomUUID(),
    companyId,
    actorId,
    // The time has milliseconds here and in the column, so what is read back has the same SHA-256.
    at: new Date(),
    area: change.area,
    targetId: change.targetId === undefined ? null : canonicalUuid(change.targetId, 'The target id'),
    before: change.before ?? null,
    after: change.after ?? null,
  }
  const sha256 = createHash('sha256').update(settingChangeText(row), 'utf8').digest('hex')
  await tx.insert(settingChange).values(row)
  await deps.audit.recordEvent(tx, {
    companyId,
    actorId,
    action: 'settings.changed',
    targetId: row.id,
    data: { sha256 },
  })
}

/** The text whose SHA-256 the activity log holds for a change. The format is fixed: every stored hash depends on it. */
export function settingChangeText(row: typeof settingChange.$inferSelect): string {
  return canonicalJson({ ...row, at: row.at.toISOString() })
}
