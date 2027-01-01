import type { FastifyInstance } from 'fastify'
import { TOLD_TO_OTHERS, VEHICLES } from '../auth/person-limits.ts'
import { memberOf } from '../business/ids.ts'
import type { Deps } from '../deps.ts'
import { limitReached, refusal } from '../errors.ts'
import { type SentDistance, shownDistance } from './distance.ts'
import { measuredOf } from './measured.ts'
import { changeRate, deleteRate, listRates, optionsOn, type RateInput, type SeenRate } from './rates.ts'
import * as schemas from './schemas.ts'
import { changeTrip, createTrip, estimateTrip, type StoredTrip, type TripChanges, type TripInput } from './service.ts'
import { yearTable } from './submitted.ts'
import { changeVehicle, createVehicle, listVehicles, type VehicleChanges, type VehicleInput } from './vehicles.ts'

const NOT_FOUND = refusal('NOT_FOUND')
const NO_CONTENT = { type: 'null', description: 'Done' }

const TRIP_REFUSALS = [
  'UNKNOWN_VEHICLE',
  'UNKNOWN_WAY',
  'MILEAGE_RATE_MISSING',
  'DATE_IN_FUTURE',
  'UNKNOWN_CATEGORY',
  'UNKNOWN_PROJECT',
  'UNKNOWN_REPORT',
  'REPORT_FULL',
]

/** Adds the routes of vehicles, trips and the rates that a company pays for them. */
export async function mileageRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  vehicleRoutes(app, deps)
  tripRoutes(app, deps)
  companyRoutes(app, deps)
}

function vehicleRoutes(app: FastifyInstance, deps: Deps): void {
  const config = { access: 'expense.create', personLimit: VEHICLES } as const

  app.get(
    '/api/vehicles',
    { config, schema: { summary: 'Lists the vehicles of the person', response: { 200: schemas.vehicles } } },
    async (request) => ({ vehicles: await listVehicles(deps, memberOf(request)) }),
  )

  app.post<{ Body: VehicleInput }>(
    '/api/vehicles',
    {
      config,
      schema: {
        summary: 'Adds a vehicle',
        body: schemas.newVehicle,
        response: {
          200: schemas.vehicle,
          201: schemas.vehicle,
          409: refusal('LIMIT_REACHED', 'ID_ALREADY_USED'),
          422: refusal('MILEAGE_OPTION_UNKNOWN'),
        },
      },
    },
    async (request, reply) => {
      const { created, vehicle } = await createVehicle(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send(vehicle)
    },
  )

  app.patch<{ Params: { id: string }; Body: VehicleChanges }>(
    '/api/vehicles/:id',
    {
      config,
      schema: {
        summary: 'Changes a vehicle, or archives it',
        params: schemas.idParams,
        body: schemas.vehicleChanges,
        response: { 200: schemas.vehicle, 404: NOT_FOUND, 422: refusal('MILEAGE_OPTION_UNKNOWN') },
      },
    },
    async (request) => changeVehicle(deps, memberOf(request), request.params.id, request.body),
  )
}

function tripRoutes(app: FastifyInstance, deps: Deps): void {
  const config = { access: 'expense.create' } as const

  app.get<{ Querystring: { day: string } }>(
    '/api/mileage/options',
    {
      config,
      schema: {
        summary: 'Lists what a vehicle can be paid by on a day',
        querystring: schemas.dayQuery,
        response: { 200: schemas.options },
      },
    },
    async (request) => optionsOn(deps, memberOf(request), request.query.day),
  )

  app.post<{ Body: SentDistance & { expenseId?: string; vehicleId: string; spentOn: string } }>(
    '/api/mileage/estimate',
    {
      config,
      schema: {
        summary: 'Calculates what a trip would be paid if it were submitted now',
        body: schemas.estimateBody,
        response: {
          200: schemas.estimate,
          404: NOT_FOUND,
          422: refusal('UNKNOWN_VEHICLE', 'MILEAGE_RATE_MISSING', 'DATE_IN_FUTURE'),
        },
      },
    },
    async (request) => estimateTrip(deps, memberOf(request), request.body),
  )

  app.post<{ Body: TripInput }>(
    '/api/mileage',
    {
      config,
      schema: {
        summary: 'Creates the expense of a trip',
        body: schemas.newTrip,
        response: {
          200: schemas.trip,
          201: schemas.trip,
          409: refusal('ID_ALREADY_USED', 'REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'TOO_MANY_UNSENT_EXPENSES'),
          422: refusal(...TRIP_REFUSALS),
          429: limitReached('TOO_MANY_NEW_EXPENSES'),
        },
      },
    },
    async (request, reply) => {
      const { created, trip } = await createTrip(deps, memberOf(request), request.body)
      return reply.code(created === 'created' ? 201 : 200).send(tripAnswer(trip))
    },
  )

  app.patch<{ Params: { expenseId: string }; Body: TripChanges & { version: number } }>(
    '/api/mileage/:expenseId',
    {
      config,
      schema: {
        summary: 'Changes a trip whose report is a draft',
        params: schemas.expenseParams,
        body: schemas.tripChanges,
        response: {
          200: schemas.trip,
          404: NOT_FOUND,
          409: refusal('REPORT_NOT_DRAFT', 'REPORT_IS_SINGLE', 'CHANGED_MEANWHILE'),
          422: refusal(...TRIP_REFUSALS),
        },
      },
    },
    async (request) => tripAnswer(await changeTrip(deps, memberOf(request), request.params.expenseId, request.body)),
  )
}

function companyRoutes(app: FastifyInstance, deps: Deps): void {
  const config = { access: 'mileage-rate.manage', personLimit: TOLD_TO_OTHERS } as const

  app.get(
    '/api/mileage/rates',
    {
      config,
      schema: {
        summary: "Lists the company's own mileage rates, who decided what, and what its country has today",
        response: { 200: schemas.rates },
      },
    },
    async (request) => listRates(deps, memberOf(request)),
  )

  app.put<{ Body: RateInput & SeenRate }>(
    '/api/mileage/rates',
    {
      config,
      schema: {
        summary:
          'Sets what the company pays for a kind of vehicle from a day on, or goes back to the official rate. Only an administrator sets a past day',
        body: schemas.rateBody,
        response: {
          200: schemas.rate,
          409: refusal('CHANGED_MEANWHILE'),
          422: refusal('RATE_IN_THE_PAST', 'MILEAGE_RATE_MISSING'),
        },
      },
    },
    async (request) => changeRate(deps, memberOf(request), request.body),
  )

  app.delete<{ Params: { id: string }; Querystring: { expectedPerKm?: string; expectedPerMile?: string } }>(
    '/api/mileage/rates/:id',
    {
      config,
      schema: {
        summary: "Deletes one of the company's own mileage rates. Only an administrator deletes one of a past day",
        params: schemas.idParams,
        querystring: schemas.removalQuery,
        response: {
          204: NO_CONTENT,
          404: NOT_FOUND,
          409: refusal('CHANGED_MEANWHILE'),
          422: refusal('RATE_IN_THE_PAST'),
        },
      },
    },
    async (request, reply) => {
      const { expectedPerKm: seen, ...byMile } = request.query
      const expected = seen === undefined ? {} : { expectedPerKm: seen === 'official' ? null : seen }
      await deleteRate(deps, memberOf(request), request.params.id, { ...expected, ...byMile })
      return reply.code(204).send()
    },
  )

  app.get<{ Params: { year: number } }>(
    '/api/mileage/years/:year',
    {
      config: { access: 'report.review' },
      schema: {
        summary: 'Compares what each vehicle was paid for a year with what the scale gives',
        params: schemas.yearParams,
        response: { 200: schemas.yearTable },
      },
    },
    async (request) => yearTable(deps, memberOf(request).companyId, request.params.year),
  )
}

function tripAnswer({ row, trip, missing, findings }: StoredTrip) {
  return {
    ...row,
    vehicleId: trip.vehicleId,
    from: trip.fromPlace,
    to: trip.toPlace,
    ...shownDistance(trip),
    measured: measuredOf(trip),
    missing,
    findings,
  }
}
