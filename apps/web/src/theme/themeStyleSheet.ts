import { type Theme, themeToCss } from '@reimbear/theme'

let styleSheet: CSSStyleSheet | undefined

/**
 * Gives the page the colours, the radius and the typeface of a theme, as CSS custom properties. The rules go into a
 * style sheet made by script and not into a `<style>` element, which a strict content security policy refuses.
 */
export function applyTheme(theme: Theme): void {
  if (styleSheet === undefined) {
    styleSheet = new CSSStyleSheet()
    document.adoptedStyleSheets.push(styleSheet)
  }
  styleSheet.replaceSync(themeToCss(theme))
}
