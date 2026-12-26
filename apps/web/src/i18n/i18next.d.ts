import type en from './en.json'

// The English catalogue is the list of keys: a key that it does not hold is a type error.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof en }
  }
}
