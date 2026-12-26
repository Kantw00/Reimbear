import { Suspense } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import tabIcon from '../../../../brand/logo/favicon.svg'
import { ToastProvider } from '../components/Toast/Toast.tsx'
import { ThemeProvider } from '../theme/ThemeProvider.tsx'
import { routes } from './router.tsx'

const router = createBrowserRouter(routes)

/** The whole application: the theme, the region for short messages, then the page of the current address. */
export function App() {
  return (
    <ThemeProvider>
      {/* The tab icon is a brand file. Named here, it is bundled like any other asset; React puts it in the head. */}
      <link rel="icon" type="image/svg+xml" href={tabIcon} />
      {/* A page that is loaded on demand shows nothing for the instant its file takes to arrive. */}
      <ToastProvider>
        <Suspense>
          <RouterProvider router={router} />
        </Suspense>
      </ToastProvider>
    </ThemeProvider>
  )
}
