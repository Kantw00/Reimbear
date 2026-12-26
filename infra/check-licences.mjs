// Checks that the licence of every dependency lets Reimbear be distributed under the AGPL-3.0. Fails on any other one,
// and on a dependency that names none.
//
// Usage: node infra/check-licences.mjs
//
// It reads the packages that are installed, so run "pnpm install" first. A package that is made for one system only, as
// those of sharp, is checked on that system.

import { execFileSync } from 'node:child_process'

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'BlueOak-1.0.0',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'Python-2.0',
  // The font that the web app holds.
  'OFL-1.1',
])

/** For what is not shipped. */
const ALLOWED_IN_DEVELOPMENT = new Set([...ALLOWED, 'MPL-2.0'])

/**
 * Licences that are allowed for some packages only, by the start of their name. The image libraries that sharp loads are
 * a file of their own, not changed and not linked into our code: the LGPL-3.0 can be combined with the AGPL-3.0.
 */
const ALLOWED_FOR = [{ licence: 'LGPL-3.0-or-later', name: '@img/sharp-libvips-' }]

/** The licences of the installed packages, as `pnpm licenses` groups them. */
function installed(...options) {
  const answer = execFileSync('pnpm', ['--recursive', 'licenses', 'list', '--json', ...options], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return Object.entries(JSON.parse(answer)).flatMap(([licence, packages]) =>
    packages.map(({ name, versions }) => ({ licence, name, versions })),
  )
}

/**
 * Tells whether an SPDX expression can be satisfied with licences that `isAllowed` accepts: one side of an `OR`, every
 * side of an `AND`, which binds tighter. An expression that cannot be read is not allowed.
 */
export function satisfies(expression, isAllowed) {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? []
  let at = 0
  const either = () => {
    let allowed = both()
    while (tokens[at] === 'OR') {
      at++
      // Read in any case, so that the position moves on.
      const other = both()
      allowed = allowed || other
    }
    return allowed
  }
  const both = () => {
    let allowed = one()
    while (tokens[at] === 'AND') {
      at++
      const other = one()
      allowed = allowed && other
    }
    return allowed
  }
  const one = () => {
    const token = tokens[at++]
    if (token !== '(') return token !== undefined && isAllowed(token)
    const allowed = either()
    return tokens[at++] === ')' && allowed
  }
  const allowed = either()
  return at === tokens.length && allowed
}

function refused(packages, allowed) {
  return packages.filter(({ licence, name }) => {
    const isAllowed = (id) =>
      allowed.has(id) || ALLOWED_FOR.some((one) => one.licence === id && name.startsWith(one.name))
    return !satisfies(licence, isAllowed)
  })
}

const describe = ({ licence, name, versions }) => `${name} ${versions.join(', ')}: ${licence}`

if (import.meta.main) {
  const shipped = installed('--prod')
  const all = installed()
  if (shipped.length === 0 || all.length === 0) throw new Error('No dependency is installed: run "pnpm install" first')
  const inProduct = refused(shipped, ALLOWED).map(describe)
  const inDevelopment = refused(all, ALLOWED_IN_DEVELOPMENT).map(describe)
  const problems = [
    ...inProduct.map((problem) => `${problem} (shipped)`),
    ...inDevelopment.filter((problem) => !inProduct.includes(problem)),
  ]
  if (problems.length > 0) {
    console.error('These licences are not allowed. See the lists in infra/check-licences.mjs.')
    for (const problem of problems) console.error(`  ${problem}`)
    process.exitCode = 1
  } else {
    console.log('Every licence is allowed.')
  }
}
