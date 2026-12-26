import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { i18n } from '../src/i18n/index.ts'

// What a test leaves behind on the page, so that the next one starts in English, in the mode of the system.
afterEach(async () => {
  cleanup()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  await i18n.changeLanguage('en')
})
