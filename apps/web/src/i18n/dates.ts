/**
 * The locale in which a day is written. English is that of Europe: "12 March" and not "March 12", as everywhere that
 * Reimbear is made for.
 */
export const dateLocale = (language: string) => (language === 'en' ? 'en-GB' : language)
