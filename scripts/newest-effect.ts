/**
 * Installs the newest patch of Effect that the peers of `package.json` take, for the tests that follow.
 *
 *     bun scripts/newest-effect.ts
 *
 * It moves `effect` and every `@effect/` package together, with the newest `@electric-sql/pglite` that the driver of
 * PGlite takes. It changes `node_modules` alone, and `bun install --frozen-lockfile` brings the pinned versions back.
 *
 * It asks for exact versions, since `bun add` answers a range by the version of `bun.lock`, and says nothing of it. It
 * then reads what is installed, and fails where a package stayed behind. Tests that ran at the pinned versions would
 * pass, and tell nothing of the newest.
 */
import { $, Glob } from 'bun'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
$.cwd(root)

const manifest = async (path: string) =>
  await Bun.file(join(root, path)).json() as Readonly<{
    version: string
    dependencies: Readonly<Record<string, string>>
    devDependencies: Readonly<Record<string, string>>
    peerDependencies: Readonly<Record<string, string>>
  }>

const { devDependencies, peerDependencies } = await manifest('package.json')
const pglite = '@electric-sql/pglite'

const effect = (await $`bun pm view effect@${peerDependencies['effect']!} version`.text()).trim()
const driver = await $`bun pm view @effect/sql-pglite@${effect} dependencies --json`.json() as Record<string, string>
const wanted = new Map(
  Object.keys(devDependencies).filter((name) => name === 'effect' || name.startsWith('@effect/')).map((name) => [name, effect]),
)
wanted.set(pglite, (await $`bun pm view ${pglite}@${driver[pglite]!} version`.text()).trim())

await $`bun add --no-save ${[...wanted].map(([name, version]) => `${name}@${version}`)}`

// The packages at the top of `node_modules`, those that another brings with it, and a second copy inside another package.
// `Glob` of Bun 1.4 scans no path through braces that hold a `/`, so an expression picks the packages.
const found = new Map<string, string>()
for (const path of new Glob('**/package.json').scanSync(join(root, 'node_modules'))) {
  const name = path.slice(0, -'/package.json'.length)
  if (/(^|\/node_modules\/)(effect|@effect\/[^/]+|@electric-sql\/pglite)$/.test(name)) {
    found.set(name, (await manifest(join('node_modules', path))).version)
  }
}
console.log([...found].map(([name, version]) => `${name}@${version}`).join('\n'))

const apart = [
  ...[...wanted.keys()].filter((name) => !found.has(name)).map((name) => `${name} is not installed`),
  ...[...found]
    .map(([name, version]) => ({ name, version, expected: name.endsWith(pglite) ? wanted.get(pglite)! : effect }))
    .filter(({ version, expected }) => version !== expected)
    .map(({ name, version, expected }) => `${name}@${version} is not at ${expected}`),
]
if (apart.length > 0) {
  console.error(apart.join('\n'))
  process.exit(1)
}
