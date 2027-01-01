// Draws the papers of `examples/examples.ts` as somebody photographs them: on a table, not quite straight. The pictures
// are in the repository, so this is only for a change of a paper.
//
//   pnpm --filter @reimbear/reading draw-examples
//
// The browser is the one of the tests in `e2e`, which this package does not depend on.
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { EXAMPLES, type Example } from '../examples/examples.ts'

const { chromium } = createRequire(new URL('../../../e2e/package.json', import.meta.url))('@playwright/test')

const line = ([words, value]: Example['parts'][number][number]) => `<p><span>${words}</span><span>${value}</span></p>`

function pageOf({ head: [title, ...under], parts, foot }: Example): string {
  return `
    <style>
      body { margin: 0; padding: 48px 0; display: grid; place-items: center; background: #8f9a94 }
      main {
        box-sizing: border-box; width: 760px; padding: 48px; rotate: -1deg; color: #2b2a28; background: #fbfaf5;
        font: 20px/1.5 'Courier New', monospace; box-shadow: 0 10px 14px rgb(0 0 0 / 25%);
      }
      h1 { margin: 0 0 8px; font: 700 32px/1.2 Georgia, serif; text-align: center }
      header p, footer p { justify-content: center; margin: 0; font-size: 17px; text-align: center }
      section, footer { margin-top: 24px; padding-top: 16px; border-top: 2px dashed #a9a59b }
      p { display: flex; justify-content: space-between; gap: 24px; margin: 6px 0; white-space: pre-wrap }
    </style>
    <main>
      <header><h1>${title}</h1>${under.map((words) => `<p>${words}</p>`).join('')}</header>
      ${parts.map((rows) => `<section>${rows.map(line).join('')}</section>`).join('')}
      <footer>${foot.map((words) => `<p>${words}</p>`).join('')}</footer>
    </main>`
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1.5 })
  for (const example of EXAMPLES) {
    await page.setContent(pageOf(example))
    const picture = await page.screenshot({ fullPage: true, type: 'jpeg', quality: 70 })
    await writeFile(new URL(`../examples/${example.name}.jpg`, import.meta.url), picture)
  }
} finally {
  await browser.close()
}
