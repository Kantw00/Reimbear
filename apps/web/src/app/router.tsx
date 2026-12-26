import { lazy } from 'react'
import type { RouteObject } from 'react-router'
import { NotFound } from '../pages/NotFound.tsx'

// The component gallery and the pages that show the layouts are tools for development. The condition is settled when
// the app is built, so a production build holds neither the routes nor the pages.
const developmentRoutes: RouteObject[] =
  import.meta.env.MODE === 'development'
    ? [
        {
          path: '/dev/components',
          Component: lazy(async () => ({ default: (await import('../pages/ComponentGallery.tsx')).ComponentGallery })),
        },
        {
          path: '/dev/layouts/auth',
          Component: lazy(async () => ({
            default: (await import('../pages/dev/AuthLayoutPreview.tsx')).AuthLayoutPreview,
          })),
        },
        {
          path: '/dev/layouts/app/*',
          Component: lazy(async () => ({
            default: (await import('../pages/dev/AppShellPreview.tsx')).AppShellPreview,
          })),
        },
      ]
    : []

/** Every address of the app and the page it shows. */
export const routes: RouteObject[] = [...developmentRoutes, { path: '*', Component: NotFound }]
