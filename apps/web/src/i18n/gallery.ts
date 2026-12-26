import { i18n } from './index.ts'
import de from './locales/de/gallery.json' with { type: 'json' }
import en from './locales/en/gallery.json' with { type: 'json' }
import fr from './locales/fr/gallery.json' with { type: 'json' }
import it from './locales/it/gallery.json' with { type: 'json' }

// The texts of the pages for development, which import this module. No page of the app does, so that a production build
// does not hold them.
for (const [language, gallery] of Object.entries({ de, en, fr, it })) {
  i18n.addResourceBundle(language, 'translation', { gallery }, true)
}
