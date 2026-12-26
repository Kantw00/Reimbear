import { lazy } from 'react'
import type { RouteObject } from 'react-router'
import { NotFound } from '../pages/NotFound.tsx'

// The component gallery is a tool for development. The condition is settled when the app is built, so a production
// build holds neither the route nor the page.
const developmentRoutes: RouteObject[] =
  import.meta.env.MODE === 'development'
    ? [
        {
          path: '/dev/components',
          Component: lazy(async () => ({ default: (await import('../pages/ComponentGallery.tsx')).ComponentGallery })),
        },
      ]
    : []

/** Every address of the app and the page it shows. */
export const routes: RouteObject[] = [...developmentRoutes, { path: '*', Component: NotFound }]
