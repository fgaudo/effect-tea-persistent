/**
 * Packs the library as npm publishes it, and tries the archive as a user does, in projects outside this repository.
 *
 *     bun run test:package
 *
 * One project installs the library with its peers, and the other without the optional one. Each is typechecked and
 * compiled there, so that what runs is plain JavaScript, on the Node and on the Bun that this script finds. The
 * versions installed are the ones of this repository, so that a release of Effect fails no commit here.
 *
 * It then asks whether a server can go back to the last release published, which has the highest tag of `origin`.
 */
import { $ } from 'bun'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const at = (name: string) => {
  const { version } = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')) as { version: string }
  return `${name}@${version}`
}

/**
 * What is amiss in an archive of these files. It holds four files, what `exports` names, and each module of the library
 * as its source and the four files built of it. A test and a program of the tests have no build, and a file that an
 * earlier build left has no source.
 */
const amiss = (files: ReadonlyArray<string>, exported: ReadonlyArray<string>): ReadonlyArray<string> => {
  const held = new Set(files)
  const alone = ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE']
  return [
    ...[...alone, ...exported.map((target) => target.replace(/^\.\//, ''))]
      .filter((file) => !held.has(file))
      .map((file) => `lacks ${file}`),
    ...files.flatMap((file) => {
      const source = /^src\/(.*)\.ts$/.exec(file)?.[1]
      if (source !== undefined) {
        const built = ['js', 'js.map', 'd.ts', 'd.ts.map'].every((extension) => held.has(`dist/${source}.${extension}`))
        return built ? [] : [`holds ${file} without its build`]
      }
      const build = /^dist\/(.*?)\.(?:js|d\.ts)(?:\.map)?$/.exec(file)?.[1]
      if (build !== undefined) return held.has(`src/${build}.ts`) ? [] : [`holds ${file} without its source`]
      return alone.includes(file) ? [] : [`holds ${file}`]
    }),
  ]
}

const folder = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-package-'))

/** Installs `packages` in a project of its own, typechecks and compiles `file` there, and runs it on Node and on Bun. */
const tried = async (file: string, packages: ReadonlyArray<string>) => {
  const project = join(folder, file)
  const sources = [`scripts/package/${file}.ts`, 'examples/quick-start/hold.ts']
  mkdirSync(project)
  for (const source of sources) cpSync(join(root, source), join(project, source))
  writeFileSync(join(project, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  writeFileSync(join(project, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'nodenext',
      strict: true,
      types: packages.some((name) => name.startsWith('@types/node@')) ? ['node'] : [],
      // The declarations of the library are read too: an import that one of them cannot resolve is an error.
      skipLibCheck: false,
      rewriteRelativeImportExtensions: true,
      rootDir: '.',
      outDir: 'out',
    },
    files: sources,
  }))
  await $`npm install --no-audit --no-fund ${packages}`.cwd(project).quiet()
  await $`node_modules/.bin/tsc`.cwd(project)
  const compiled = `out/scripts/package/${file}.js`
  await Promise.all([$`node ${compiled}`.cwd(project), $`${process.execPath} ${compiled}`.cwd(project)])
  return project
}

/**
 * Has the last release published open the last file of `stored/`, by its own code and its own test of a file, as its tag
 * holds them. So a name that this code gives otherwise fails nothing. It fails where that release reads the file amiss,
 * and where the file of a release published has changed. It says what it did, since most runs have no file to open.
 *
 * That test compares the entities of the first file alone. Of a new one it sees that the release does not die on it, and
 * not that it reads a new form amiss. Whoever adds a form decides that, as `docs/design.md` says of a migration.
 */
const goneBack = async () => {
  const inOrder = (names: ReadonlyArray<string>) =>
    [...names].sort((one, other) => one.localeCompare(other, 'en', { numeric: true }))
  const listed = await $`git ls-remote --tags --refs origin`.cwd(root).text()
  const tag = inOrder([...listed.matchAll(/refs\/tags\/(v\d+\.\d+\.\d+)$/gm)].map(([, name]) => name!)).at(-1)
  if (tag === undefined) return 'no release is published, so no server goes back to one'
  const release = join(folder, 'release')
  mkdirSync(release)
  // A clone may lack the tag, as the shallow one of the CI does.
  await $`git fetch --no-tags origin ${`refs/tags/${tag}:refs/tags/${tag}`}`.cwd(root).quiet()
  await $`git archive --output=${release}.tar ${tag}`.cwd(root)
  await $`tar -xf ${release}.tar -C ${release}`
  const text = (at: string, file: string) => readFileSync(join(at, 'stored', file), 'utf8')
  const files = inOrder(readdirSync(join(release, 'stored')))
  for (const file of files) {
    if (text(root, file) !== text(release, file)) throw new Error(`${tag} published stored/${file}, which never changes: write another`)
  }
  const last = inOrder(readdirSync(join(root, 'stored'))).at(-1)!
  if (last === files.at(-1)) return `${tag} published the last file of stored/, and so reads it`
  const migrations = (at: string, file: string) =>
    JSON.stringify((JSON.parse(text(at, file)) as { rows: Record<string, unknown> }).rows['effecttea_migrations'])
  if (migrations(root, last) !== migrations(release, files.at(-1)!)) return `a migration stands between ${tag} and this code`
  cpSync(join(root, 'stored', last), join(release, 'stored', last))
  await $`${process.execPath} install --frozen-lockfile`.cwd(release).quiet()
  const opening = `the file of ${last.replace(/\.json$/, '')}, opened by a user`
  await $`${process.execPath} test src/runtime.stored.test.ts -t ${opening}`.cwd(release)
  return `${tag} opens stored/${last}`
}

try {
  // Where the host's npm is set to `ignore-scripts`, it skips `prepack`, and would pack the build of an earlier commit.
  await $`npm pack --ignore-scripts=false --pack-destination ${folder}`.cwd(root).quiet()
  const archive = join(folder, readdirSync(folder).find((name) => name.endsWith('.tgz'))!)
  const files = (await $`tar -tzf ${archive}`.text()).trim().split('\n').map((file) => file.replace(/^package\//, ''))
  const { exports } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { exports: Record<string, string> }
  const faults = amiss(files, Object.values(exports))
  if (faults.length > 0) throw new Error(`the archive ${faults.join(', ')}`)
  const [, without] = await Promise.all([
    tried('whole', [archive, at('effect'), at('@effect/sql-sqlite-node'), at('typescript'), at('@types/node')]),
    tried('without-peer', [archive, at('effect'), at('typescript')]),
  ])
  if (existsSync(join(without, 'node_modules/@effect/sql-sqlite-node'))) throw new Error('the peer is not optional')
  console.log(`packed ${files.length} files, and tried them on Node ${(await $`node --version`.text()).trim()} and Bun ${Bun.version}`)
  console.log(await goneBack())
} finally {
  rmSync(folder, { recursive: true, force: true })
}
