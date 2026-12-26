import type { paths } from '@reimbear/api-types'
import { api } from '../../api/client.ts'
import type { Language } from '../../i18n/index.ts'

/**
 * What everyone knows of the measuring of trips: whether it is on, and who does it. The state, the key and the use are
 * only there for those who manage the settings or read the activity.
 */
export type MapsStatus = paths['/api/maps']['get']['responses'][200]['content']['application/json']
export type FoundPlace =
  paths['/api/mileage/places']['post']['responses'][200]['content']['application/json']['places'][number]
export type Way = paths['/api/mileage/ways']['post']['responses'][200]['content']['application/json']
export type WayAsked = paths['/api/mileage/ways']['post']['requestBody']['content']['application/json']

export const readMaps = () => api.GET('/api/maps')
export const saveMapsKey = (key: string) => api.PUT('/api/maps/key', { body: { key } })
export const testMapsKey = () => api.POST('/api/maps/test')
export const removeMapsKey = () => api.DELETE('/api/maps/key')

/** Without a text, the places of the last trips of the person. A text goes in the body, where no log keeps it. */
export const findPlaces = (text: string, language: Language) =>
  api.POST('/api/mileage/places', { body: { language, ...(text !== '' && { text }) } })
export const measureWay = (body: WayAsked) => api.POST('/api/mileage/ways', { body })

/** The part of the mileage rates page where the measuring is set up. */
export const TRIP_DISTANCE = 'trip-distance'
