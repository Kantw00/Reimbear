import { createHmac } from 'node:crypto'
import type { PoolClient } from 'pg'
import { canonicalJson } from '../../../src/audit/canonical-json.ts'
import { deriveKey } from '../../../src/crypto/secrets.ts'
import { key as masterKey } from '../../valid-env.ts'

// The notices, the changes of settings and the activity log. See ../two-years.ts.

/** Accountants are told of every report, managers of those of their team, and the others of their own. */
export const NOTICES = `
  insert into app.notice (company_id, user_id, kind, report_id, data, created_at, read_at)
  select c.company_id, pg_temp.id('user', c.company_id, case when i % 2 = 0 then 2 + i / 2 % 2 when i % 4 = 1
      then 4 + i / 4 % c.teams else 1 + i % c.people end),
    case when i % 2 = 0 then 'report-to-review' when i % 4 = 1 then 'report-submitted' else 'report-approved' end,
    pg_temp.id('report', c.company_id, 1 + (i - 1) * c.reports / c.notices), '{"round": "1", "level": "1"}', at,
    case when i < c.notices * 0.98 then at + interval '1 day' end
  from co c cross join lateral generate_series(1, c.notices) as i
  cross join lateral (select now() - (c.notices - i) * interval '730 days' / c.notices as at) as t;
  insert into app.notice_preference (company_id, user_id, kind, email)
  select company_id, pg_temp.id('user', company_id, n), 'report-approved', false
  from co cross join lateral generate_series(1, people) as n;
`

export const CHANGES = `
  insert into app.setting_change (company_id, actor_id, at, area, target_id, before, after)
  select company_id, pg_temp.id('user', company_id, 1 + i % 3), now() - (changes - i) * interval '730 days' / changes,
    (array['category', 'project', 'rule', 'team', 'manager', 'accounts'])[1 + i % 6],
    pg_temp.id('project', company_id, 1 + i % 40), jsonb_build_object('name', 'Before ' || i),
    jsonb_build_object('name', 'After ' || i)
  from co cross join lateral generate_series(2, changes) as i
  -- The first one is that of the rate, whose history the product reads.
  union all
  select company_id, pg_temp.id('user', company_id, 1), now() - interval '735 days', 'mileage-rate', id, null,
    jsonb_build_object('vehicleKind', vehicle_kind, 'fromDay', from_day, 'perKm', per_km)
  from app.mileage_rate join co using (company_id);
`

/** The logs of the others, whose hashes nobody checks. */
export const OTHER_EVENTS = `
  insert into app.audit_event (company_id, seq, occurred_at, actor_id, action, target_id, data, prev_hash, hash)
  select company_id, i, now() - (events - i) * interval '730 days' / events, pg_temp.id('user', company_id, 1 + i % people),
    'report.submit', pg_temp.id('report', company_id, 1 + i % reports)::text, '{"round": 1, "level": 1}',
    encode(sha256((i - 1)::text::bytea), 'hex'), encode(sha256(i::text::bytea), 'hex')
  from co cross join lateral generate_series(1, events) as i where not is_large;
`

const ACTIONS = ['report.submit', 'report.approve', 'report.review', 'report.export', 'settings.changed'] as const

/** What the log of one company is made from: its people, its members, its teams and its reports. */
type Subjects = {
  users: readonly string[]
  members: readonly string[]
  teams: readonly string[]
  reports: readonly string[]
}

/** Writes a log that `verifyLog` finds whole. */
export async function writeEvents(client: PoolClient, companyId: string, count: number, of: Subjects): Promise<void> {
  const key = deriveKey(masterKey, 'audit-log')
  const pick = (list: readonly string[], index: number) => list[index % list.length] ?? ''
  const start = Date.now() - 730 * 86_400_000
  const span = (Date.now() - start) / count
  const columns: unknown[][] = [[], [], [], [], [], [], []]
  let prevHash = '0'.repeat(64)
  for (let seq = 1; seq <= count; seq += 1) {
    // Someone joined the company in a team once in a while.
    const joins = seq % 1000 === 1
    const event = {
      companyId,
      seq,
      occurredAt: new Date(start + Math.floor(seq * span)).toISOString(),
      actorId: pick(of.users, seq),
      action: joins ? 'invitation.accepted' : pick(ACTIONS, seq),
      targetId: joins ? pick(of.members, seq) : pick(of.reports, Math.floor((seq * of.reports.length) / count)),
      data: joins ? { teamId: pick(of.teams, seq) } : { round: 1, level: 1, sha256: prevHash },
    }
    const hash = createHmac('sha256', key)
      .update(`${prevHash}\n${canonicalJson({ v: 1, ...event })}`)
      .digest('hex')
    const { occurredAt, actorId, action, targetId, data } = event
    for (const [index, value] of [seq, occurredAt, actorId, action, targetId, JSON.stringify(data), hash].entries()) {
      columns[index]?.push(value)
    }
    prevHash = hash
  }
  await client.query(
    `insert into app.audit_event (company_id, seq, occurred_at, actor_id, action, target_id, data, hash, prev_hash)
     select $1, *, lag(e.hash, 1, repeat('0', 64)) over (order by e.seq)
     from unnest($2::bigint[], $3::timestamptz[], $4::uuid[], $5::text[], $6::text[], $7::jsonb[], $8::text[])
       as e (seq, occurred_at, actor_id, action, target_id, data, hash)`,
    [companyId, ...columns],
  )
}
