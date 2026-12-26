import axe from 'axe-core'

/**
 * The accessibility rules that a piece of a page breaks, as `rule: element`. Contrast is left out: it needs a browser
 * that lays the page out, and is checked from the theme's colours instead. The rule that all content sits in a
 * landmark is a rule for whole pages: it is applied with `wholePage`, as for the shell.
 */
export async function axeViolations(container: Element, options: { wholePage?: boolean } = {}): Promise<string[]> {
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: options.wholePage === true } },
    // The test environment loads no page into a frame, so there is nothing to check inside one.
    iframes: false,
  })
  return violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`))
}
