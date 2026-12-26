import type { FastifyInstance } from 'fastify'
import type { Deps } from '../deps.ts'
import { accountingRoutes } from './accounting-routes.ts'
import { categoryRoutes } from './category-routes.ts'
import { historyRoutes } from './history-routes.ts'
import { projectRoutes } from './project-routes.ts'
import { ruleRoutes } from './rule-routes.ts'
import { vatRateRoutes } from './vat-rate-routes.ts'

/** Adds the routes of the accounting settings, the categories, the projects, the rules and the VAT rates of a company. */
export async function settingsRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  accountingRoutes(app, deps)
  categoryRoutes(app, deps)
  projectRoutes(app, deps)
  ruleRoutes(app, deps)
  vatRateRoutes(app, deps)
  historyRoutes(app, deps)
}
