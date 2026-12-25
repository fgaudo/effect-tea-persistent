/**
 * Applies each mutation of `scripts/mutations.ts` to a copy of the repository, one at a time, and runs each test the
 * mutation names alone, in a process of its own. It fails when one of those tests passes under its mutation: the check
 * the mutation takes out is then held by no test it names. Before any mutation runs, each test named runs alone on the
 * code unchanged, and must pass, since a test that fails there would kill every mutation that names it. Each test runs
 * on PGlite, and one that only a server of PostgreSQL holds runs on the server that `POSTGRES_URL` names. Where it names
 * none, the runner ends by naming each mutation that such tests alone kill, which it did not check.
 *
 *     bun run mutations [<name>…]              the mutations whose name holds one of the arguments, or all of them
 *     bun run mutations --discover <name>…     each file of the tests under each, listing every test that fails
 *     --jobs=<n>                               how many copies run at once, half the processors by default
 *
 * The runner refuses a mutation whose text it does not find exactly once in its file, and one that names no test. A
 * test counts as failed where `bun test` prints its failure, or where its run hangs, so a mutation that breaks the
 * loading of a file kills nothing. The copies are made in the system's temporary folder, where `node_modules` is linked, and the working tree
 * is never written.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { type Mutation, mutations } from './mutations.ts'

const root = resolve(import.meta.dir, '..')

/** A test by its file and its name as `bun test` prints it, each `describe` before it and ` > ` between them. */
type Test = readonly [file: string, name: string]

/** What makes a mutation tell nothing: a file or a test that does not exist, or a text not found once in its file. */
export const refusals = (list: ReadonlyArray<Mutation>, discovering = false): ReadonlyArray<string> => {
  const names = new Set<string>()
  return list.flatMap((mutation) => {
    const found: Array<string> = []
    if (names.has(mutation.name)) found.push('its name is another mutation\'s')
    names.add(mutation.name)
    if (mutation.killedBy.length === 0 && !discovering) found.push('it names no test')
    for (const [file] of mutation.killedBy) if (!existsSync(join(root, file))) found.push(`no test file ${file}`)
    if (!existsSync(join(root, mutation.file))) found.push(`no file ${mutation.file}`)
    else {
      const count = readFileSync(join(root, mutation.file), 'utf8').split(mutation.from).length - 1
      if (count !== 1) found.push(`its text is found ${count} times in ${mutation.file}`)
    }
    if (mutation.from === mutation.to) found.push('it changes nothing')
    return found.map((reason) => `${mutation.name}: ${reason}`)
  })
}

/** A copy of the working tree, with no `node_modules` and no `.git`, where the root's `node_modules` is linked. */
const copy = (): string => {
  const at = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-mutant-'))
  cpSync(root, at, {
    recursive: true,
    filter: (path) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(path.slice(root.length)),
  })
  symlinkSync(join(root, 'node_modules'), join(at, 'node_modules'), 'junction')
  return at
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The environment of a run, without `SCHEDULES`, `HISTORY_SEED` and `HISTORY_PATH`: one left in the shell would run
 * other histories than `bun test` runs. It names the server only where the run is `onServer`.
 */
const environment = (onServer: boolean) => {
  const { SCHEDULES: _schedules, HISTORY_SEED: _seed, HISTORY_PATH: _path, POSTGRES_URL: server, ...rest } = Bun.env
  return onServer && server ? { ...rest, POSTGRES_URL: server } : rest
}

/**
 * Runs `bun test` in `at`, and gives what it printed, whether it passed, and whether it hung. A run past five minutes
 * is killed, and hung: a test that fails may leave a fiber that keeps the process alive. What the process printed
 * before it was killed is kept, and names a test that timed out.
 */
const tested = async (at: string, args: ReadonlyArray<string>, onServer = false) => {
  const child = Bun.spawn(['bun', 'test', ...args], {
    cwd: at,
    env: environment(onServer),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 300_000,
  })
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  const code = await child.exited
  return { passed: code === 0, hung: child.signalCode !== null, output: `${err}${out}` }
}

/**
 * Runs the test alone, and says whether it passed, failed, hung, was skipped or was not found. A test that hangs under
 * a mutation fails by it, since the same test passes in time on the code unchanged.
 */
const alone = async (at: string, [file, name]: Test, onServer = false): Promise<'passed' | 'failed' | 'hung' | 'skipped' | 'missing'> => {
  const pattern = `^${name.split(' > ').map(escaped).join(' ')}$`
  const { passed, hung, output } = await tested(at, [`./${file}`, '-t', pattern], onServer)
  if (hung) return 'hung'
  if (passed) return / [1-9]\d* pass/.test(output) ? 'passed' : / [1-9]\d* skip/.test(output) ? 'skipped' : 'missing'
  return output.includes(`(fail) ${name}`) ? 'failed' : 'missing'
}

/** Applies the mutation in the copy `at`, runs `run`, and gives the file back as it was. */
const mutated = async <A>(at: string, mutation: Mutation, run: () => Promise<A>): Promise<A> => {
  const path = join(at, mutation.file)
  const original = readFileSync(path, 'utf8')
  writeFileSync(path, original.replace(mutation.from, () => mutation.to))
  try {
    return await run()
  } finally {
    writeFileSync(path, original)
  }
}

/** Runs `each` on every item, with `jobs` copies of the repository at once, and gives the results in order. */
const pooled = async <A, B>(
  items: ReadonlyArray<A>,
  jobs: number,
  each: (at: string, item: A) => Promise<B>,
): Promise<ReadonlyArray<B>> => {
  const results: Array<B> = []
  let next = 0
  const worker = async () => {
    const at = copy()
    try {
      while (next < items.length) {
        const index = next++
        results[index] = await each(at, items[index] as A)
      }
    } finally {
      rmSync(at, { recursive: true, force: true })
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker))
  return results
}

/** The test files `bun test` runs, from the root of the repository. */
const testFiles = (): ReadonlyArray<string> =>
  [...new Bun.Glob('src/**/*.test.ts').scanSync({ cwd: root })].sort()

/** The tests of `file` that failed, each as the list writes it. */
const failures = (file: string, output: string): ReadonlyArray<string> =>
  [...output.matchAll(/^\(fail\) (.*?)(?: \[[\d.]+m?s\])?$/gm)].map((found) => `['${file}', ${JSON.stringify(found[1])}]`)

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      discover: { type: 'boolean', default: false },
      jobs: { type: 'string', default: String(Math.max(1, Math.floor(availableParallelism() / 2))) },
    },
  })
  const jobs = Number(values.jobs)
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error(`--jobs is no positive integer: ${values.jobs}`)
  const chosen = mutations.filter((m) => positionals.length === 0 || positionals.some((name) => m.name.includes(name)))
  const refused = refusals(chosen, values.discover)
  if (refused.length > 0) {
    console.error(refused.join('\n'))
    process.exit(1)
  }
  const started = Date.now()
  const seconds = () => Math.round((Date.now() - started) / 1000)

  // Each file runs on its own, so that a file that hangs under a mutation loses the failures of no other.
  if (values.discover) {
    const files = testFiles()
    const runs = chosen.flatMap((mutation) => files.map((file) => ({ mutation, file })))
    const found = await pooled(runs, jobs, async (at, { mutation, file }) => {
      const { hung, output } = await mutated(at, mutation, () => tested(at, [`./${file}`], true))
      // A file that hangs still names the tests that failed or timed out before, as the hung one may be among them.
      return hung ? [`${file} hangs`, ...failures(file, output)] : failures(file, output)
    })
    for (const [index, mutation] of chosen.entries()) {
      const lines = found.slice(index * files.length, (index + 1) * files.length).flat()
      console.log(`${mutation.name}\n  ${lines.join('\n  ') || 'no test fails'}`)
    }
    console.log(`\n${chosen.length} mutations discovered in ${seconds()}s`)
    process.exit(0)
  }

  const tests = [...new Map(chosen.flatMap((m) => m.killedBy).map((test) => [JSON.stringify(test), test])).values()]
  const textOf = (test: Test) => JSON.stringify(test)
  const ofServer = new Set<string>()
  const unmutated = await pooled(tests, jobs, async (at, test) => {
    const status = await alone(at, test)
    if (status !== 'skipped' || !Bun.env['POSTGRES_URL']) return status
    ofServer.add(textOf(test))
    // A test skipped on a server too would check nothing anywhere.
    const there = await alone(at, test, true)
    return there === 'skipped' ? 'missing' : there
  })
  const skipped = new Set(tests.filter((_, at) => unmutated[at] === 'skipped').map(textOf))
  const broken = tests.flatMap((test, at) =>
    unmutated[at] === 'passed' || unmutated[at] === 'skipped' ? [] : [`${unmutated[at]} unmutated: ${test.join(': ')}`])
  if (broken.length > 0) {
    console.error(broken.join('\n'))
    process.exit(1)
  }
  console.error(`${tests.length - skipped.size} tests pass unmutated and ${skipped.size} are skipped, in ${seconds()}s`)

  const runs = (mutation: Mutation) => mutation.killedBy.filter((test) => !skipped.has(textOf(test)))
  const checked = chosen.filter((mutation) => runs(mutation).length > 0)
  const results = await pooled(checked, jobs, async (at, mutation) => {
    const passed: Array<string> = []
    await mutated(at, mutation, async () => {
      for (const test of runs(mutation)) {
        const status = await alone(at, test, ofServer.has(textOf(test)))
        if (status !== 'failed' && status !== 'hung') passed.push(`  ${status}: ${test.join(': ')}`)
      }
    })
    console.log(passed.length === 0 ? `killed\t${mutation.name}` : `SURVIVED\t${mutation.name}\n${passed.join('\n')}`)
    return passed.length === 0
  })
  // A server that went down meanwhile would have failed each of its tests, and so killed each of their mutations.
  const last = tests.find((test) => ofServer.has(textOf(test)))
  if (last !== undefined && (await pooled([last], 1, (at, test) => alone(at, test, true)))[0] !== 'passed') {
    console.error(`the server answers no more, so its mutations tell nothing: ${last.join(': ')}`)
    process.exit(1)
  }
  const survived = results.filter((killed) => !killed).length
  const unchecked = chosen.filter((mutation) => !checked.includes(mutation))
  for (const { name } of unchecked) console.log(`UNCHECKED, as POSTGRES_URL names no server\t${name}`)
  console.log(`\n${chosen.length} mutations, ${survived} survived, ${unchecked.length} unchecked, ${tests.length} tests, in ${seconds()}s`)
  process.exit(survived === 0 ? 0 : 1)
}
