import type { FastifyInstance } from 'fastify'
import { approvalRoutes } from '../approvals/routes.ts'
import type { PeriodicTask } from '../background.ts'
import type { Deps } from '../deps.ts'
import { expenseRoutes } from '../expenses/routes.ts'
import { exportRoutes } from '../exports/routes.ts'
import { lookRoutes } from '../look/routes.ts'
import { mapsRoutes } from '../maps/routes.ts'
import { wayTasks } from '../maps/ways.ts'
import { mileageRoutes } from '../mileage/routes.ts'
import { reminderTasks } from '../notices/reminders.ts'
import { noticeRoutes } from '../notices/routes.ts'
import { paymentRoutes } from '../payments/routes.ts'
import { peopleRoutes } from '../people/routes.ts'
import { policyRoutes } from '../policy/routes.ts'
import { privacyRoutes } from '../privacy/routes.ts'
import { fetchTasks } from '../rates/fetch.ts'
import { rateRoutes } from '../rates/routes.ts'
import { readingRoutes } from '../reading/routes.ts'
import { cleanupTasks } from '../receipts/cleanup.ts'
import { receiptRoutes } from '../receipts/routes.ts'
import { reportPdfRoutes } from '../reports/pdf.ts'
import { reportRoutes } from '../reports/routes.ts'
import { reviewRoutes } from '../review/routes.ts'
import { settingsRoutes } from '../settings/routes.ts'

/** Each adds the routes of one area, with their whole path, and names what runs its jobs. */
const AREAS = [
  peopleRoutes,
  settingsRoutes,
  policyRoutes,
  receiptRoutes,
  rateRoutes,
  noticeRoutes,
  lookRoutes,
  expenseRoutes,
  mileageRoutes,
  mapsRoutes,
  readingRoutes,
  reportRoutes,
  reportPdfRoutes,
  approvalRoutes,
  reviewRoutes,
  exportRoutes,
  paymentRoutes,
  privacyRoutes,
]

/**
 * Adds the routes of the business code, after those of accounts and companies. Each area is a plugin of its own: a
 * parser or a hook that it adds is for its routes alone.
 */
export async function registerBusiness(app: FastifyInstance, deps: Deps): Promise<void> {
  for (const area of AREAS) await app.register(async (scope) => area(scope, deps))
}

/** What the business code does again and again while the server runs. */
export function businessTasks(deps: Deps): PeriodicTask[] {
  return [...cleanupTasks(deps), ...fetchTasks(deps), ...reminderTasks(deps), ...wayTasks(deps)]
}
