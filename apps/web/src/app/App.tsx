import { Suspense } from 'react'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { ToastProvider } from '../components/Toast/Toast.tsx'
import { TabIcon } from '../theme/TabIcon.tsx'
import { ThemeProvider } from '../theme/ThemeProvider.tsx'
import { routes } from './router.tsx'

const router = createBrowserRouter(routes)

/** The whole application: the theme, the region for short messages, then the page of the current address. */
export function App() {
  return (
    <ThemeProvider>
      <TabIcon />
      {/* A page that is loaded on demand shows nothing for the instant its file takes to arrive. */}
      <ToastProvider>
        <Suspense>
          <RouterProvider router={router} />
        </Suspense>
      </ToastProvider>
    </ThemeProvider>
  )
}
