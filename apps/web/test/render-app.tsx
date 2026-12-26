import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '../src/app/router.tsx'
import { ToastProvider } from '../src/components/index.ts'
import { ThemeProvider } from '../src/theme/ThemeProvider.tsx'
import { stubSystemTheme } from './system-theme.ts'

/** Opens the whole app at an address. `location()` tells the address it is at now, with its query. */
export function renderApp(address: string) {
  stubSystemTheme('light')
  const router = createMemoryRouter(routes, { initialEntries: [address] })
  const rendered = render(
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </ThemeProvider>,
  )
  return {
    ...rendered,
    router,
    location: () => router.state.location.pathname + router.state.location.search,
  }
}
