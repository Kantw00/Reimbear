import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'
import { OVER_MODAL } from '../src/components/Dialog/useModal.ts'
import { i18n } from '../src/i18n/index.ts'

configure({
  // A message is on the page twice for a second: to be seen, and to be read aloud. A search by text means the one seen.
  defaultIgnore: `script, style, [${OVER_MODAL}] > [role] *`,
  // A computer that does many things at once is slow, and not wrong.
  asyncUtilTimeout: 4000,
})

// The test environment cannot make an address for a picture held in memory, as the logo of the theme is. Each
// picture gets an address of its own, as in a browser.
let pictures = 0
URL.createObjectURL = () => `blob:test/${++pictures}`
URL.revokeObjectURL = () => {}

// What a test leaves behind on the page, so that the next one starts in English and in light mode.
afterEach(async () => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  document.documentElement.setAttribute('data-theme', 'light')
  await i18n.changeLanguage('en')
})
