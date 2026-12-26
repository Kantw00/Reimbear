import axe from 'axe-core'

/**
 * The accessibility rules that a piece of a page breaks, as `rule: element`. Two rules are left out: contrast, which
 * needs a browser that lays the page out and is checked from the theme's colours instead, and the rule that all
 * content sits in a landmark, which is a rule for whole pages.
 */
export async function axeViolations(container: Element): Promise<string[]> {
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    // The test environment loads no page into a frame, so there is nothing to check inside one.
    iframes: false,
  })
  return violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`))
}
