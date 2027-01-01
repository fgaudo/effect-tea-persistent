/**
 * The check of the rules that the form of the code keeps. It reads the text of every module
 * of `src/` and of its folders that is not a test, with its comments, strings, regular expressions and the text of its
 * templates taken out:
 * - every fork goes through a set of fibers with the context of a deploy, or is a rehearsal's with the context of its
 *   scenario, neither of which holds a transaction, and the line above it says so: a fork of Effect would run with its
 *   caller's context;
 * - `src/program.ts`, which a browser imports for a program's schemas, reaches no module of Node or of Bun, through
 *   the modules of `src/` and of Effect that it imports, nor does `src/index.program.ts`, the entry
 *   a browser imports it through;
 * - `src/index.ts`, the main entry, reaches through `src/` neither Effect's Cluster nor the modules of a test, which
 *   the entry `index.testing.ts` gives;
 * - each entry exports the names of `surface` alone, so that a name is added, renamed or taken out on purpose;
 * - a count, a name the module both raises and lowers, is raised in the acquisition and lowered in the release of one
 *   `Effect.acquireUseRelease`, whose raise no interruption splits from its lowering;
 * - a module of a group, a folder of `src/` beside a module of its name, is imported only by that module and by the
 *   files of the folder;
 * - a module imports no file of the tests: a test, named `.test.ts`, or a file only tests import, named
 *   `<module>.test_<role>.ts`, which the other rules do not read;
 * - `bun test` runs no file only tests import, so no role ends in `_test` or `_spec`;
 * - no statement deletes the row of an entity, which holds the count of its incarnations, so that an incarnation is
 *   never drawn again and a sweep reads a key gone as work that has ended. Every statement that deletes is listed.
 *
 * It checks too the form of the examples, of the workflows and of the documents, and the budgets of lines.
 *
 * A fork that must keep the transaction is preceded by a line comment that says `Keeps the transaction:` and why,
 * and still passes the option, which no comment excuses. A
 * count that one fiber raises and another lowers is preceded, at each raise and lowering, by a line comment that says
 * `Raised and lowered by two fibers:` and why. It is a test, so that `bun test` runs it.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, posix, relative, sep } from 'node:path'
import { docsOf, stabilityOf } from '../scripts/jsdoc.ts'
import { refusals } from '../scripts/mutate.ts'
import { mutations } from '../scripts/mutations.ts'
import { changelogAmiss, releaseNotes } from '../scripts/release-notes.ts'

/** `text` with what is not code as spaces: comments, strings, regular expressions, and the text of templates. */
export const codeOf = (text: string): string => {
  const out = text.split('')
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < out.length; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' '
  }
  // The depth of braces at each `${` of a template open, so that its `}` resumes the template's text.
  const templates: Array<number> = []
  let depth = 0
  // The last character of code, which tells a regular expression from a division.
  let last = ''
  let word = ''
  let i = 0
  // Blanks the text of a template from `from`, and gives where code resumes: after its end, or after a `${`.
  const template = (from: number): number => {
    let j = from
    while (j < text.length) {
      if (text[j] === '\\') j += 2
      else if (text[j] === '`') {
        blank(from, j)
        return j + 1
      } else if (text[j] === '$' && text[j + 1] === '{') {
        blank(from, j)
        templates.push(depth)
        depth += 1
        last = '{'
        return j + 2
      } else j += 1
    }
    blank(from, j)
    return j
  }
  while (i < text.length) {
    const c = text[i]!
    if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i)
      const to = end === -1 ? text.length : end
      blank(i, to)
      i = to
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const to = end === -1 ? text.length : end + 2
      blank(i, to)
      i = to
    } else if (c === '\'' || c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      blank(i + 1, j)
      i = j + 1
      last = 'x'
    } else if (c === '`') {
      i = template(i + 1)
      last = 'x'
    } else if (c === '}' && templates.length > 0 && templates.at(-1) === depth - 1) {
      depth -= 1
      templates.pop()
      i = template(i + 1)
      last = 'x'
    } else if (
      c === '/' && (last === '' || '(,=:[!&|?{};+-*%<>~^'.includes(last) || ['return', 'typeof', 'case'].includes(word))
    ) {
      let j = i + 1
      let inClass = false
      while (j < text.length && text[j] !== '\n') {
        if (text[j] === '\\') j += 1
        else if (text[j] === '[') inClass = true
        else if (text[j] === ']') inClass = false
        else if (text[j] === '/' && !inClass) break
        j += 1
      }
      blank(i + 1, j)
      i = j + 1
      last = 'x'
      word = ''
    } else {
      if (c === '{') depth += 1
      if (c === '}') depth -= 1
      if (/[\w$]/.test(c)) {
        word = /[\w$]/.test(last) ? word + c : c
        last = c
      } else if (!/\s/.test(c)) {
        last = c
        word = ''
      }
      i += 1
    }
  }
  return out.join('')
}

/** A call found in code: where its name starts, and the span of each argument, its parentheses aside. */
type Call = Readonly<{ at: number; args: ReadonlyArray<readonly [from: number, to: number]> }>

/** The call whose `(` is at `open`, with its arguments split at the commas of its own depth. */
const callAt = (code: string, at: number, open: number): Call => {
  const args: Array<readonly [number, number]> = []
  let depth = 0
  let from = open + 1
  for (let i = open; i < code.length; i++) {
    const c = code[i]!
    if ('([{'.includes(c)) depth += 1
    else if (')]}'.includes(c)) {
      depth -= 1
      if (depth === 0) {
        if (code.slice(from, i).trim() !== '') args.push([from, i])
        return { at, args }
      }
    } else if (c === ',' && depth === 1) {
      args.push([from, i])
      from = i + 1
    }
  }
  return { at, args }
}

const lineOf = (text: string, at: number) => text.slice(0, at).split('\n').length

/** Whether the line comments right above the line of `at` say `marker`. */
const marked = (text: string, at: number, marker: string) => {
  const lines = text.split('\n')
  const said: Array<string> = []
  for (let n = lineOf(text, at) - 2; n >= 0 && lines[n]!.trim().startsWith('//'); n--) said.unshift(lines[n]!.trim())
  return said.join(' ').includes(marker)
}

const forkMarkers = ["Forks from the deploy's context:", "Forks from the scenario's context:"]
const countMarker = 'Raised and lowered by two fibers:'

/**
 * The forks of `text` whose line is not marked as forking from a context with no transaction, one line each. A fork of
 * Effect runs with the context of the fiber that forks it, which may hold its caller's transaction. So `src` forks
 * through a set of fibers that captured the context of a deploy, which refuses a transaction. A rehearsal forks a run
 * with the context of its scenario, which holds no transaction of the world's client, since the world alone has it.
 */
export const forksAmiss = (text: string): ReadonlyArray<string> => {
  const code = codeOf(text)
  const found: Array<string> = []
  // A name of a fork is read wherever it stands: called, passed as a value, or imported under another name. A set of
  // fibers is read where it is used, and not where its module is imported.
  const forks =
    /\b(forkChild|forkIn|forkScoped|forkDetach|runForkWith|runCallbackWith|runPromiseWith|runPromiseExitWith|runSyncWith|runSyncExitWith)\b|\b(FiberMap|FiberSet|FiberHandle)\./g
  for (const match of code.matchAll(forks)) {
    if (!forkMarkers.some((marker) => marked(text, match.index, marker))) found.push(`${lineOf(text, match.index)}: ${match[1] ?? match[2]}`)
  }
  return found
}

/**
 * The statements of `text` that delete rows or a table, each with its table, or with the code that gives the table. The
 * statements stand in the text of templates, so the whole text is read, comments too.
 */
export const deletions = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(
    /\b(DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|DROP\s+TABLE(?:\s+IF\s+EXISTS)?)\s+(?:ONLY\s+)?(\$\{[^}]*\}|["\w.]+)/giu,
  )].map((match) => `${lineOf(text, match.index)}: ${match[1]!.replace(/\s+/gu, ' ').toUpperCase()} ${match[2]}`)

/**
 * The lines of `text` that step the machine or write a storage, outside comments and strings. A rehearsal calls the
 * process's functions for these, as effect-tea's lint keeps its testing tools from its core's transitions.
 */
export const stepsOwn = (text: string): ReadonlyArray<string> =>
  [...codeOf(text).matchAll(/\bMachine\.(?:step|start)\b|\bstorage\.writing\b/gu)]
    .map((match) => `${lineOf(text, match.index)}: ${match[0]}`)

/**
 * The lists `text` spreads into the arguments of a call, one line each. The stack bounds how many arguments a call takes,
 * so a list that grows with what is stored ends in a `RangeError`. A function passes on its own rest parameter, which
 * its caller wrote as arguments, and a list written in the call has the length the code shows.
 */
export const listsSpread = (text: string): ReadonlyArray<string> => {
  const code = codeOf(text)
  const rest = new Set([...code.matchAll(/\.\.\.([\w$]+)\s*(?::[^=;{}]*?)?\)\s*(?::[^=;{}]*?)?(?:=>|\{)/g)].map((match) => match[1]!))
  const found: Array<string> = []
  // A call's `(` follows its name, the `)` or `]` of what gives it, a `!`, or the `>` of its type arguments.
  for (const match of code.matchAll(/(?<=[\w$)\]!>])\(/g)) {
    for (const [from, to] of callAt(code, match.index, match.index).args) {
      const spread = /^\s*\.\.\.\s*([^]*?)\s*$/.exec(code.slice(from, to))?.[1]
      if (spread === undefined || spread.startsWith('[') || rest.has(spread)) continue
      if (/^[\w$]+\s*:/.test(spread)) continue
      found.push(`${lineOf(text, from + code.slice(from, to).indexOf('...'))}: ...${spread}`)
    }
  }
  return found
}

/** The raises and lowerings of a count in `text` that no `Effect.acquireUseRelease` pairs and none says why. */
export const countsSplit = (text: string): ReadonlyArray<string> => {
  const code = codeOf(text)
  const sites: Array<{ at: number; name: string; raise: boolean }> = []
  for (const match of code.matchAll(/([A-Za-z_$][\w$]*)\s*(\+\+|--|\+=|-=)|(\+\+|--)\s*(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)/g)) {
    const operator = match[2] ?? match[3]!
    sites.push({ at: match.index, name: (match[1] ?? match[4])!, raise: operator.startsWith('+') })
  }
  const raised = new Set(sites.filter((site) => site.raise).map((site) => site.name))
  const lowered = new Set(sites.filter((site) => !site.raise).map((site) => site.name))
  const pairs = [...code.matchAll(/\bEffect\.acquireUseRelease\(/g)].map((match) =>
    callAt(code, match.index, match.index + match[0].length - 1)
  )
  const within = (at: number, span: readonly [number, number] | undefined) =>
    span !== undefined && at >= span[0] && at < span[1]
  const found: Array<string> = []
  for (const site of sites) {
    if (!(raised.has(site.name) && lowered.has(site.name))) continue
    if (marked(text, site.at, countMarker)) continue
    // The raise in the acquisition of one call, and a lowering of the same name in its release.
    const paired = pairs.some((call) => {
      const [acquire, , release] = call.args
      const raises = sites.some((other) => other.name === site.name && other.raise && within(other.at, acquire))
      const lowers = sites.some((other) => other.name === site.name && !other.raise && within(other.at, release))
      return raises && lowers && within(site.at, site.raise ? acquire : release)
    })
    if (!paired) found.push(`${lineOf(text, site.at)}: ${site.name} ${site.raise ? 'raised' : 'lowered'} outside one acquireUseRelease`)
  }
  return found
}

/**
 * The specifiers `text` imports or exports from, statically or by an `import()` of a string. A `from` or an `import`
 * inside a comment or a string is not code, as `codeOf` reads it, and names no module.
 */
export const importsOf = (text: string): ReadonlyArray<string> => {
  const code = codeOf(text)
  return [...text.matchAll(/\bfrom\s*(['"])([^'"\n]+)\1|\bimport\s*\(?\s*(['"])([^'"\n]+)\3/g)]
    .filter((match) => code[match.index] !== ' ')
    .map((match) => match[2] ?? match[4]!)
}

/**
 * What `text` uses of the package effect that Effect does not mark stable. A module is given as its specifier, and a
 * member of a stable module as `specifier.member`, since a stable module may hold members that a minor release changes.
 * `sourceOf` gives the source of a module, and `undefined` for one it does not find.
 *
 * A member is a name imported, or one read from a module imported whole. A use whose tag the check does not find is
 * given too, so that a person looks at it. Such a use is a member whose comment `docsOf` does not find, a module used
 * whole as a value, given as `specifier.*`, or an import of another form that `importsOf` finds. A member that shares its
 * name with an unstable declaration of its module is given as well.
 *
 * The check does not see a property of a value or of an object of options, as `supervisor` of a fiber, whose type alone
 * says where it comes from.
 */
export const unstableUses = (
  text: string,
  sourceOf: (specifier: string) => string | undefined,
): ReadonlyArray<string> => {
  const code = codeOf(text)
  const clauses = [
    ...text.matchAll(/\b(?:import\s+(?:type\s+)?\*\s*as\s+(\w+)|(?:import|export)\s+(?:type\s+)?\{([^}]*)\})\s*from\s*(['"])([^'"\n]+)\3/g),
  ].filter((match) => code[match.index] !== ' ')
  const specifiers = importsOf(text).filter((specifier) => /^effect(\/|$)/.test(specifier))
  return [...new Set(specifiers)].flatMap((specifier) => {
    const source = sourceOf(specifier)
    if (source === undefined || stabilityOf(source, []) !== 'stable') return [specifier]
    const read = clauses.filter((match) => match[4] === specifier)
    if (read.length < specifiers.filter((other) => other === specifier).length) return [`${specifier}: not read`]
    const members = read.flatMap(([, whole, named]) =>
      whole === undefined
        ? named!.split(',').map((name) => name.trim().replace(/^type\s+/, '').split(/\s/)[0]!).filter((name) => name !== '')
        // The first is the name in the import itself. A dot before the name makes it another's property, and three dots spread it.
        : [...code.matchAll(new RegExp(`(?<![\\w$]|(?<!\\.\\.)\\.)${whole}\\b(?:\\s*\\.\\s*(\\w+))?`, 'g'))].slice(1).map((match) => match[1] ?? '*')
    )
    return [...new Set(members)].filter((member) => {
      const docs = docsOf(source, member)
      return docs.length === 0 || docs.some((doc) => stabilityOf(source, doc) !== 'stable')
    }).map((member) => `${specifier}.${member}`)
  })
}

/**
 * Each module of Node or of Bun that `entry` reaches through what it imports, as `file: specifier`. A specifier
 * that `resolve` does not turn into the path of a file is a module built into the platform, such as `crypto`.
 */
export const platformModulesReached = (
  entry: string,
  read: (file: string) => string,
  resolve: (specifier: string, from: string) => string,
): ReadonlyArray<string> => {
  const found: Array<string> = []
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const specifier of importsOf(read(file))) {
      const resolved = /^(node|bun)(:|$)/.test(specifier) ? specifier : resolve(specifier, file)
      if (isAbsolute(resolved)) visit(resolved)
      else found.push(`${file}: ${specifier}`)
    }
  }
  visit(entry)
  return found
}

/**
 * Each import in `files` that reaches a module of a group from outside it, as `file: specifier`. `files` maps each
 * path under `src/`, written with `/`, to its text. A group is a folder of `src/` beside a module of its name, as
 * `runtime/` beside `runtime.ts`, and is entered through that module alone.
 */
export const groupsCrossed = (files: ReadonlyMap<string, string>): ReadonlyArray<string> => {
  const groups = new Set(
    [...files.keys()].flatMap((file) => {
      const [folder, ...rest] = file.split('/')
      return rest.length > 0 && files.has(`${folder}.ts`) ? [folder!] : []
    }),
  )
  const found: Array<string> = []
  for (const [file, text] of files) {
    for (const specifier of importsOf(text)) {
      if (!specifier.startsWith('.')) continue
      const target = posix.normalize(posix.join(posix.dirname(file), specifier))
      const [group, ...rest] = target.split('/')
      if (rest.length === 0 || !groups.has(group!)) continue
      if (file === `${group}.ts` || file.startsWith(`${group}/`)) continue
      found.push(`${file}: ${specifier}`)
    }
  }
  return found
}

/** Whether `file` is one of the tests: a test, or a file only tests import. */
export const ofTheTests = (file: string): boolean => /\.test(_\w+)?\.ts$/.test(file)

/**
 * Whether `bun test` runs `file`, by the patterns of Bun's documentation at the version pinned, in
 * `node_modules/bun-types/docs/test/discovery.mdx`.
 */
export const runByBunTest = (file: string): boolean => /(\.|_)(test|spec)\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/.test(file)

/**
 * The files only tests import, named `<module>.test_<role>.ts`, that `bun test` runs as tests, since their role ends
 * in `_test` or `_spec`.
 */
export const sharedFilesRun = (files: ReadonlyArray<string>): ReadonlyArray<string> =>
  files.filter((file) => /\.test_\w+\.ts$/.test(file) && runByBunTest(file))

/** The imports of a file of the tests by a module, as `file: specifier`, given the text of each file by its path. */
export const testsImported = (texts: ReadonlyMap<string, string>): ReadonlyArray<string> =>
  [...texts].filter(([file]) => !ofTheTests(file)).flatMap(([file, text]) =>
    importsOf(text).filter((specifier) => specifier.startsWith('.') && ofTheTests(specifier))
      .map((specifier) => `${file}: ${specifier}`)
  )

/**
 * Every file of `src/` and of its folders, as a path under `src/` written with `/`. They are sorted, since a disk
 * lists them in any order.
 */
const filesOfSrc = readdirSync(import.meta.dir, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll(sep, '/'))
  .filter((file) => file.endsWith('.ts'))
  .sort()
const modules = filesOfSrc.filter((file) => !ofTheTests(file))
const each = (check: (text: string) => ReadonlyArray<string>) =>
  modules.flatMap((file) => check(readFileSync(join(import.meta.dir, file), 'utf8')).map((line) => `${file}:${line}`))

/**
 * The names that each entry exports, with `type` before one that is a type alone. Each is a promise to a user: a name
 * added costs them nothing, and one renamed or taken out costs them an edit. `AGENTS.md` says what earns a place here.
 */
const surface: Readonly<Record<string, ReadonlyArray<string>>> = {
  'index.ts': [
    "export * from './index.program.ts'",
    'check', 'createTables', 'launch', 'Unavailable',
    'type After', 'type Checked', 'type CheckedEntities', 'type CheckFailure', 'type Comparison', 'type Criterion',
    'type Found', 'type Handle', 'type Inspected', 'type Keep', 'type LaunchOptions', 'type Query', 'type Reading',
    'type Reindexed', 'type Resumption', 'type Runtime', 'type Suspended', 'type Waiting',
  ],
  'index.program.ts': [
    'Answer', 'create', 'Creation', 'defect', 'Entities', 'Id', 'index', 'InvariantDefect', 'isRejected', 'key',
    'noWork', 'operation', 'program', 'reference', 'reject', 'rejectWith', 'RequestId', 'send', 'timer', 'versionOf',
    'type Address', 'type DeclaredKeys', 'type Flagged', 'type FlagsOf', 'type IdempotencyKey',
    'type IdempotentRunnerMeta', 'type Index', 'type Indexes', 'type Json', 'type Key', 'type Keys',
    'type KeyWithParameter', 'type Meta', 'type Migrated', 'type Migration', 'type Origin', 'type Piece',
    'type Program', 'type Receiver', 'type Reference', 'type Rejected', 'type RejectedWith', 'type Reply',
    'type Runner', 'type RunnerMeta', 'type Runners', 'type Scalar', 'type Schemas', 'type SenderOf',
    'type ServicesOf', 'type Timer', 'type Types', 'type TypesOf', 'type Update', 'type Work',
  ],
  'index.testing.ts': [
    'EntitySuspended', 'migrationViolations', 'projectionViolations', 'rehearse',
    'type Allows', 'type Candidate', 'type Member', 'type MigrationCase', 'type MigrationViolation', 'type Pending',
    'type ProjectionViolation', 'type Rehearsal', 'type World',
  ],
}

/**
 * What an entry exports, each by the name a user imports. Whatever the entry holds beside its lists of names is given as it is,
 * so that a name exported in another form is found, and is no part of `surface`.
 */
const exportsOf = (text: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  const rest = codeOf(text).replaceAll(/export (?:\{([^}]*)\}|\*) from '[^']*'/g, (whole, list: string | undefined, at: number) => {
    // The code of a string is blank, so the module that an `export *` names is read off the text.
    found.push(...(list === undefined ? [text.slice(at, at + whole.length)] : list.split(',')))
    return ''
  })
  // A name exported under another is known to a user by the other.
  return [...found.map((name) => name.replace(/\S+ as /, '')), ...rest.split('\n')]
    .map((name) => name.trim())
    .filter((name) => name !== '')
}

describe('the form of src', () => {
  test('every fork of src runs with the context of a deploy or of a scenario, which holds no transaction', () => {
    expect(modules).toContain('runtime.ts')
    expect(each(forksAmiss)).toEqual([])
  })

  test('every count of src is raised and lowered by one Effect.acquireUseRelease', () => {
    expect(each(countsSplit)).toEqual([])
  })

  // An entity that ended keeps its row and its projection, and a caller's reply goes by a sweep alone. A row of the outbox
  // stays until the reader that handled it deletes it. So a statement added here is one that `docs/guide/operator.md`
  // must tell of, where it says what a sweep and a step delete.
  test('src deletes by these statements alone, none of which deletes the row of an entity, a projection or the outbox', () => {
    expect(each(deletions).map((found) => found.replace(/:\d+:/, ''))).toEqual([
      'storage/entities.ts DELETE FROM effecttea_answers',
      'storage/entities.ts DELETE FROM effecttea_entity_keys',
      'storage/entities.ts DELETE FROM effecttea_mailbox',
      'storage/entities.ts DELETE FROM effecttea_replies',
      'storage/entities.ts DELETE FROM ${sql(table)}',
      'storage/entities.ts DELETE FROM effecttea_waiting',
      'storage/entities.ts DELETE FROM effecttea_replies',
      'storage/entities.ts DELETE FROM ${sql(table)}',
    ])
    // The `table` of the two is a key of `keptForRuns`.
    const kept = /^export const keptForRuns = \{$([^]*?)^\}/m.exec(readFileSync(join(import.meta.dir, 'storage/entities.ts'), 'utf8'))
    expect([...kept![1]!.matchAll(/^  (\w+):/gm)].map((match) => match[1]))
      .toEqual(['effecttea_replies', 'effecttea_answers', 'effecttea_waiting'])
  })

  test('no list of src is spread into the arguments of a call, whose number the stack bounds', () => {
    expect(each(listsSpread)).toEqual([])
  })

  // A rehearsal that stepped the machine itself would be a second runtime, which the tests of the runtime miss.
  test('src/rehearse.ts steps no machine and writes no storage, and leaves both to the process', () => {
    expect(stepsOwn(readFileSync(join(import.meta.dir, 'rehearse.ts'), 'utf8'))).toEqual([])
  })

  // A rehearsal that took a part of a job, as `Process.step`, would join the rest by hand, and lack a rule of the process.
  test('src/rehearse.ts takes from the process whole jobs alone, and no other than these', () => {
    const text = readFileSync(join(import.meta.dir, 'rehearse.ts'), 'utf8')
    const named = [...text.matchAll(/^import (.*) from '\.\/process\.ts'$/gm)].map((match) => match[1])
    expect(named).toEqual(['* as Process', '{ type Deployment, type Handle, type Keep, keptFor, type Resumption, type Unavailable }'])
    expect([...new Set([...codeOf(text).matchAll(/\bProcess\.(\w+)/g)].map((match) => match[1]!))].sort()).toEqual([
      'Process',
      'Sends',
      'create',
      'deployed',
      'failedInDatabase',
      'finish',
      'halt',
      'handleOf',
      'machineOf',
      'make',
      'moved',
      'owing',
      'ran',
      'resume',
      'round',
      'runOf',
      'send',
      'transaction',
      'until',
    ])
  })

  // The runtime and a rehearsal are two hosts of one process, and neither is built on the other.
  test('src/process.ts and src/rehearse.ts import nothing of src/runtime.ts', () => {
    for (const file of ['process.ts', 'rehearse.ts']) {
      const imported = importsOf(readFileSync(join(import.meta.dir, file), 'utf8'))
      expect(imported).toContain('./storage.ts')
      expect(imported).not.toContain('./runtime.ts')
    }
  })

  // `index.program.ts` is the entry a browser imports a program's module through.
  test.each(['program.ts', 'index.program.ts'])('src/%s reaches no module of Node or of Bun, through src and Effect', (
    module,
  ) => {
    const entry = join(import.meta.dir, module)
    const reached: Array<string> = []
    const found = platformModulesReached(entry, (file) => {
      reached.push(file)
      return readFileSync(file, 'utf8')
    }, (specifier, from) => Bun.resolveSync(specifier, join(from, '..')))
    // The walk reads the modules of Effect as they are published, which is what a browser loads.
    expect(reached.some((file) => file.includes(join('node_modules', 'effect', 'dist')))).toBe(true)
    expect(found.map((line) => relative(import.meta.dir, line))).toEqual([])
  })
  // A user who installs no optional peer imports the main entry, and `./testing` alone reaches the peer.
  test('src/index.ts reaches neither Cluster, nor a driver of a database, nor the modules of a test, through src', () => {
    const apart = ['rehearse.ts', 'testing.ts', 'index.testing.ts']
      .map((file) => join(import.meta.dir, file))
    const found = platformModulesReached(
      join(import.meta.dir, 'index.ts'),
      // The walk reads the modules of `src/` alone: a module of Effect is named by its specifier.
      (file) => (file.startsWith(import.meta.dir) ? readFileSync(file, 'utf8') : ''),
      (specifier, from) => {
        if (/^(effect\/(cluster|rpc|workflow)\b|@effect\/)/.test(specifier)) return specifier
        const resolved = Bun.resolveSync(specifier, join(from, '..'))
        return apart.includes(resolved) ? specifier : resolved
      },
    )
    // `machine.ts` imports `node:crypto`, which a process on one machine has: only the modules set apart fail.
    expect(found.filter((line) => !/: (node|bun)(:|$)/.test(line)).map((line) => relative(import.meta.dir, line)))
      .toEqual([])
  })
  // The README promises that a change of `effect/sql` costs an update of the runtime, never of the pure core.
  test.each(['program.ts', 'machine.ts'])('src/%s reaches no module of effect/sql, through src', (module) => {
    const found = platformModulesReached(
      join(import.meta.dir, module),
      (file) => (file.startsWith(import.meta.dir) ? readFileSync(file, 'utf8') : ''),
      (specifier, from) =>
        /^(effect\/sql|@effect\/sql)\b/.test(specifier) ? specifier : Bun.resolveSync(specifier, join(from, '..')),
    )
    expect(found.filter((line) => !/: (node|bun)(:|$)/.test(line)).map((line) => relative(import.meta.dir, line)))
      .toEqual([])
  })
  // The README tells a user what of Effect may change in a minor release, and that the pure core uses none of it.
  test('src uses one unstable module of the package effect, the one the README names, no unstable member of a stable one, and the pure core uses neither', () => {
    const sources = join(import.meta.dir, '..', 'node_modules', 'effect', 'src')
    const sourceOf = (specifier: string) => {
      const path = join(sources, specifier.slice('effect/'.length))
      const file = [`${path}.ts`, join(path, 'index.ts')].find((candidate) => existsSync(candidate))
      return file === undefined ? undefined : readFileSync(file, 'utf8')
    }
    const found = modules.map((module) => ({
      module,
      unstable: unstableUses(readFileSync(join(import.meta.dir, module), 'utf8'), sourceOf),
    }))
    expect([...new Set(found.flatMap(({ unstable }) => unstable))]).toEqual(['effect/sql'])
    expect(found.filter(({ module }) => module === 'machine.ts' || module === 'program.ts')).toEqual([
      { module: 'machine.ts', unstable: [] },
      { module: 'program.ts', unstable: [] },
    ])
    expect(readFileSync(join(import.meta.dir, '../README.md'), 'utf8')).toContain("depends on Effect's unstable module `effect/sql`,")
  })
  test('each entry exports the names listed for it, and no other', async () => {
    // The package may gain an entry, so its entries are read off `package.json`, which names what a user imports, and
    // off `tsconfig.json`, which names what the examples import by the same names.
    const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8')
    const manifest = JSON.parse(read('package.json')) as Readonly<{ name: string; exports: Readonly<Record<string, string>> }>
    const { compilerOptions: { paths } } = Bun.JSONC.parse(read('tsconfig.json')) as Readonly<{
      compilerOptions: Readonly<{ paths: Readonly<Record<string, ReadonlyArray<string>>> }>
    }>
    expect(Object.values(paths).flat().sort()).toEqual(Object.keys(surface).map((entry) => `./src/${entry}`).sort())
    const built = Object.entries(paths).map(([name, [file]]) =>
      [name.replace(manifest.name, '.'), file!.replace(/^\.\/src\/(.*)\.ts$/, './dist/$1.js')] as const
    )
    expect(manifest.exports).toEqual(Object.fromEntries(built))
    // A name of the main entry would hide the same one of the entry of a program, a type's too.
    const named = ['index.ts', 'index.program.ts'].flatMap((entry) => surface[entry]!.map((name) => name.replace(/^type /, '')))
    expect(named.filter((name, at) => named.indexOf(name) !== at)).toEqual([])
    const values = (entry: string) => surface[entry]!.filter((name) => !/^(type|export) /.test(name))
    for (const [entry, names] of Object.entries(surface)) {
      expect([...exportsOf(readFileSync(join(import.meta.dir, entry), 'utf8'))].sort()).toEqual([...names].sort())
      // The main entry gives all of the entry of a program.
      const given = entry === 'index.ts' ? [...values(entry), ...values('index.program.ts')] : values(entry)
      expect(Object.keys(await import(`./${entry}`)).sort()).toEqual(given.sort())
    }
  })
  // The library's tests run on its own programs, in `src/fixtures/`, so that a change of an example breaks none.
  test('a module of a group of src is imported only by the entry of the group and by the files of its folder', () => {
    expect(modules).toContain('storage/entities.ts')
    const texts = new Map(filesOfSrc.map((file) => [file, readFileSync(join(import.meta.dir, file), 'utf8')]))
    expect(groupsCrossed(texts)).toEqual([])
  })
  test('bun test runs no file of src or of the examples that only tests import', () => {
    const examples = readdirSync(join(import.meta.dir, '..', 'examples'), { recursive: true, encoding: 'utf8' })
      .map((file) => `examples/${file.replaceAll(sep, '/')}`)
    expect(filesOfSrc).toContain('runtime.test_shared.ts')
    expect(sharedFilesRun([...filesOfSrc, ...examples])).toEqual([])
  })

  test('no module of src imports a file of the tests', () => {
    expect(filesOfSrc).toContain('runtime.test_shared.ts')
    expect(modules).not.toContain('runtime.test_shared.ts')
    const texts = new Map(filesOfSrc.map((file) => [file, readFileSync(join(import.meta.dir, file), 'utf8')]))
    expect(testsImported(texts)).toEqual([])
  })
  test('no file of src imports an example', () => {
    expect(filesOfSrc).toContain('fixtures/order.ts')
    const found = filesOfSrc.flatMap((file) =>
      importsOf(readFileSync(join(import.meta.dir, file), 'utf8'))
        .filter((specifier) => specifier.includes('examples/'))
        .map((specifier) => `${file}: ${specifier}`)
    )
    expect(found).toEqual([])
  })

  // A change that rewrites a text a mutation replaces would leave the check it takes out unchecked.
  test('every mutation finds its text once in its file, and names a test', () => {
    expect(mutations.length).toBeGreaterThan(0)
    expect(refusals(mutations)).toEqual([])
  })
})

describe('the form of the examples', () => {
  // An example is what a user copies, so it imports the library by the package's name, as a user does (AGENTS.md).
  test("an example imports the library by the package's name, and no file of src", () => {
    const examples = join(import.meta.dir, '..', 'examples')
    const files = readdirSync(examples, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(0)
    const found = files.flatMap((file) =>
      importsOf(readFileSync(join(examples, file), 'utf8'))
        .filter((specifier) => specifier.includes('/src/') || specifier.startsWith('../src'))
        .map((specifier) => `${file}: ${specifier}`)
    )
    expect(found).toEqual([])
  })
  // The README shows the quick start's files whole, so a change of the API that `bun test` finds in them fails here
  // until the README shows it too.
  test("the README's quick start is the code of examples/quick-start, each file whole", () => {
    const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8').replaceAll('\r\n', '\n')
    const readme = read('README.md')
    const start = readme.indexOf('## Quick start\n')
    expect(start).toBeGreaterThan(-1)
    const section = readme.slice(start, readme.indexOf('\n## ', start))
    const blocks = [...section.matchAll(/```ts\n([\s\S]*?)```\n/g)].map(([, code]) => code)
    expect(blocks).toEqual([read('examples/quick-start/hold.ts'), read('examples/quick-start/hold.test.ts')])
  })
  // The guide shows parts of the examples, so a change of the API that `bun test` finds in them fails here until the
  // guide shows it too. A part is cut at an elision, and compared without indentation or blank lines.
  test("the guide's code is found in the examples, part by part", () => {
    const root = join(import.meta.dir, '..')
    const read = (file: string) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
    const lines = (code: string) => code.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    const examples = readdirSync(join(root, 'examples'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => lines(read(join('examples', file))))
    const elides = (line: string) => line.includes('…') || /^\/\/ (in |[\w-]+\.ts$)/.test(line)
    const holds = (file: ReadonlyArray<string>, part: ReadonlyArray<string>) =>
      file.some((_, at) => part.every((line, offset) => file[at + offset] === line))
    const pages = ['README.md', ...readdirSync(join(root, 'docs', 'guide')).map((page) => `docs/guide/${page}`)]
    expect(pages).toContain('docs/guide/items.md')
    const missing = pages.flatMap((page) => {
      const text = read(page)
      return [...text.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].flatMap((block) => {
        const parts: Array<Array<string>> = [[]]
        for (const line of lines(block[1] ?? '')) {
          if (elides(line)) parts.push([])
          else parts.at(-1)?.push(line)
        }
        const at = text.slice(0, block.index).split('\n').length
        return parts
          .filter((part) => part.length > 0 && !examples.some((file) => holds(file, part)))
          .map((part) => `${page}:${at}: ${part[0]}`)
      })
    })
    expect(missing).toEqual([])
  })
})

/**
 * The keys the check of a workflow reads, at each level. A key not listed may make a job run nothing, or ignore
 * its failure, as `if`, `continue-on-error` or a matrix's `exclude` do, so the check refuses it.
 */
const keysRead = {
  workflow: ['name', 'on', 'jobs'],
  job: ['runs-on', 'timeout-minutes', 'strategy', 'services', 'steps'],
  strategy: ['fail-fast', 'matrix'],
  step: ['name', 'uses', 'with', 'run', 'env', 'working-directory'],
} as const

type Workflow = Readonly<Record<string, unknown>>

/**
 * What a workflow runs: the events that start it, each job that divides a run of `bun test` into shards by its matrix,
 * and the commands of each other job that the check asks for. A job of `matrix` runs its commands in the order given,
 * and no other, the last once for each command of its matrix.
 */
type Runs = Readonly<{
  on: ReadonlyArray<string>
  divided: Readonly<Record<string, string>>
  runs: Readonly<Record<string, ReadonlyArray<string>>>
  matrix: Readonly<Record<string, Readonly<{ steps: ReadonlyArray<string>; run: ReadonlyArray<string> }>>>
}>

/**
 * The workflows that run the checks. `ci.yml` runs on every push and pull request, and its job `check` runs no test.
 * `nightly.yml` runs by a schedule and by hand. Its job `newest` moves Effect once the pinned versions are installed,
 * since an install after the move would bring them back.
 */
const workflows = {
  'ci.yml': {
    on: ['pull_request', 'push'],
    divided: { test: 'bun test' },
    runs: {
      check: [
        'bun audit',
        'bun run typecheck',
        'bun run links',
        'bun audit --ignore=GHSA-g3hv-75wg-m249 --ignore=GHSA-c859-jr93-m5j4',
        'bun run build',
      ],
      package: ['bun run test:package'],
      spikes: ['bun run test:spikes'],
      orders: ['bun run test:orders --without=open'],
      postgres: ['bun run test:postgres'],
    },
    matrix: {},
  },
  'nightly.yml': {
    on: ['schedule', 'workflow_dispatch'],
    divided: { release: 'bun run test:release' },
    runs: { 'audit': ['bun audit'], 'release-postgres': ['bun run test:postgres'] },
    matrix: {
      newest: {
        steps: ['bun install --frozen-lockfile', 'bun scripts/newest-effect.ts', '${{ matrix.run }}'],
        run: [
          'bun run typecheck',
          'bun test',
          'bun run test:spikes',
          'POSTGRES_URL=postgres://postgres:postgres@localhost:5432/postgres bun run test:postgres',
        ],
      },
    },
  },
} as const satisfies Readonly<Record<string, Runs>>

/**
 * What a workflow, given as parsed, does not keep of `expected`. An event starts it whatever the branch and the files,
 * and a schedule names its times. Every key the workflow holds is one of `keysRead`, but those of a matrix: it holds
 * `shard` alone in a job of `divided`, and `run` alone in a job of `matrix`.
 */
export const workflowRefused = (workflow: Workflow, expected: Runs): ReadonlyArray<string> => {
  const found: Array<string> = []
  const object = (value: unknown): Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const keys = (at: string, value: unknown, allowed: ReadonlyArray<string>) => {
    for (const key of Object.keys(object(value))) if (!allowed.includes(key)) found.push(`${at}: ${key}`)
  }
  keys('workflow', workflow, keysRead.workflow)
  const on = object(workflow['on'])
  const triggers = Object.keys(on).sort()
  if (triggers.join() !== expected.on.join()) found.push(`on: ${triggers.join(', ')}`)
  for (const trigger of triggers) {
    const times = on[trigger]
    const kept = trigger === 'schedule'
      ? Array.isArray(times) && times.length > 0 && times.every((time) => typeof object(time)['cron'] === 'string')
      : times === null
    if (!kept) found.push(`on.${trigger}: ${trigger === 'schedule' ? 'no time' : 'filtered'}`)
  }
  const jobs = object(workflow['jobs'])
  const steps = (name: string): ReadonlyArray<Readonly<Record<string, unknown>>> => {
    const listed = object(jobs[name])['steps']
    return Array.isArray(listed) ? listed.map(object) : []
  }
  const runs = (name: string) => steps(name).flatMap((step) => typeof step['run'] === 'string' ? [step['run']] : [])
  const matrix = (name: string) => object(object(object(jobs[name])['strategy'])['matrix'])
  for (const [name, job] of Object.entries(jobs)) {
    keys(name, job, keysRead.job)
    keys(`${name}.strategy`, object(job)['strategy'], keysRead.strategy)
    keys(`${name}.strategy.matrix`, matrix(name), name in expected.divided ? ['shard'] : name in expected.matrix ? ['run'] : [])
    // A job that moves Effect tests nothing at the pinned versions.
    if (!(name in expected.matrix) && runs(name).some((run) => run.includes('newest-effect'))) found.push(`${name}: moves Effect`)
    steps(name).forEach((step, at) => keys(`${name}.steps[${at}]`, step, keysRead.step))
  }
  for (const name of Object.keys({ ...expected.divided, ...expected.runs, ...expected.matrix })) {
    if (!(name in jobs)) found.push(`${name}: missing`)
  }
  for (const [name, command] of Object.entries(expected.divided)) {
    const shard = matrix(name)['shard']
    const shards = Array.isArray(shard) ? shard : []
    if (shards.length < 2 || shards.some((value, at) => value !== at + 1)) {
      found.push(`${name}: shards ${JSON.stringify(shard)}`)
    }
    const commands = runs(name).filter((run) => run.startsWith(command))
    const whole = `${command} --shard=\${{ matrix.shard }}/${shards.length}`
    if (commands.length !== 1 || commands[0] !== whole) found.push(`${name}: runs ${JSON.stringify(commands)}`)
  }
  for (const [name, commands] of Object.entries(expected.runs)) {
    for (const command of commands) if (!runs(name).includes(command)) found.push(`${name}: does not run ${command}`)
  }
  for (const [name, { steps: ordered, run }] of Object.entries(expected.matrix)) {
    if (!Bun.deepEquals(runs(name), ordered)) found.push(`${name}: runs ${JSON.stringify(runs(name))}`)
    if (!Bun.deepEquals(matrix(name)['run'], run)) found.push(`${name}: matrix ${JSON.stringify(matrix(name)['run'])}`)
  }
  for (const run of runs('check')) if (run.includes('test')) found.push(`check: runs ${run}`)
  return found
}

type Manifest =
  & Readonly<Partial<Record<'dependencies' | 'devDependencies' | 'peerDependencies', Readonly<Record<string, string>>>>>
  & Readonly<{ peerDependenciesMeta?: Readonly<Record<string, Readonly<{ optional: boolean }>>> }>

/**
 * The packages of Effect that a manifest gives apart from the version of `effect` it develops on, as `name@range`. A move
 * of Effect's version moves `effect` and every `@effect/` package together, since a driver left behind keeps the
 * premises of the version the move leaves. A peer takes the patches of that version too, by a tilde, and no minor: Effect
 * may change an unstable module in a minor. None is a dependency, which would give a user a second copy of Effect.
 */
export const effectPackagesApart = (manifest: Manifest): ReadonlyArray<string> => {
  const version = manifest.devDependencies?.['effect']
  if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) return [`effect@${version}`]
  const apart = (section: Readonly<Record<string, string>> | undefined, wanted: string) =>
    Object.entries(section ?? {})
      .filter(([name, range]) => (name === 'effect' || name.startsWith('@effect/')) && range !== wanted)
      .map(([name, range]) => `${name}@${range}`)
  return [
    ...apart(manifest.peerDependencies, `~${version}`),
    ...apart(manifest.dependencies, 'none'),
    ...apart(manifest.devDependencies, version),
  ]
}

/**
 * The files of the tests that reach `src/storage.test_databases.ts` through their imports and that `command`, a run
 * of `bun test`, does not run, given the text of each file by its path from the root. Such a file runs on PostgreSQL
 * on the CI's server only if the job of PostgreSQL runs it. A filter of `bun test` runs every file whose path holds it.
 * Where one filter starts with `./`, Bun 1.4 takes each of them for the path of a file or of a folder, and passes over in
 * silence one that is neither.
 */
export const postgresMissed = (texts: ReadonlyMap<string, string>, command: string): ReadonlyArray<string> => {
  const reaches = new Map<string, boolean>()
  const reached = (file: string): boolean => {
    if (file === 'src/storage.test_databases.ts') return true
    const known = reaches.get(file)
    if (known !== undefined) return known
    reaches.set(file, false)
    const found = importsOf(texts.get(file) ?? '').some((specifier) =>
      specifier.startsWith('.') && reached(posix.normalize(posix.join(posix.dirname(file), specifier)))
    )
    reaches.set(file, found)
    return found
  }
  const filters = command.split(/\s+/).map((word) => word.replace(/^'|'$/g, '')).slice(2)
    .filter((word) => word !== '' && !word.startsWith('-'))
  const paths = filters.some((filter) => filter.startsWith('./'))
  const runs = (file: string) =>
    filters.some((filter) => paths ? `${file}/`.startsWith(posix.normalize(`${filter}/`)) : file.includes(filter))
  return [...texts.keys()].filter((file) => runByBunTest(file) && reached(file) && !runs(file)).sort()
}

const workflowOfTheRepository = (file: keyof typeof workflows) =>
  Bun.YAML.parse(readFileSync(join(import.meta.dir, '..', '.github', 'workflows', file), 'utf8')) as Workflow

/** A part of the repository with the number of lines it stays under. */
type Budget = Readonly<{ part: string; under: number; holds: (file: string) => boolean }>

/**
 * The modules outside the budget of the runtime, beside the programs of `src/fixtures/`. A new module counts in the
 * budget, so that code moved to one is counted.
 */
const outsideTheRuntime = new Set(
  ['check', 'index', 'index.program', 'index.testing', 'machine', 'program', 'rehearse', 'testing'].map((name) =>
    `src/${name}.ts`
  ),
)

/**
 * The budgets of `AGENTS.md`, counted without the tests. A change that does not fit first takes out what serves no more,
 * and then raises the number. Its commit says in a line what the lines buy.
 */
const budgets: ReadonlyArray<Budget> = [
  {
    part: 'the process, the runtime and the storage',
    under: 4_406,
    holds: (file) =>
      file.startsWith('src/') && !file.startsWith('src/fixtures/') && !outsideTheRuntime.has(file),
  },
  { part: 'AGENTS.md', under: 217, holds: (file) => file === 'AGENTS.md' },
  { part: 'docs/design.md', under: 1_233, holds: (file) => file === 'docs/design.md' },
  { part: 'docs/roadmap.md', under: 320, holds: (file) => file === 'docs/roadmap.md' },
]

/** Each budget that `texts` do not keep, with its count of lines, and each budget that holds no file. */
const budgetsPassed = (list: ReadonlyArray<Budget>, texts: ReadonlyMap<string, string>): ReadonlyArray<string> =>
  list.flatMap(({ part, under, holds }) => {
    const held = [...texts].filter(([file]) => holds(file))
    if (held.length === 0) return [`${part}: no file`]
    const lines = held.reduce((sum, [, text]) => sum + text.split('\n').length - 1, 0)
    return lines < under ? [] : [`${part}: ${lines} lines, and not under ${under}`]
  })

test('each part of the repository with a budget stays under its lines', () => {
  const root = join(import.meta.dir, '..')
  const files = [...modules.map((file) => `src/${file}`), 'AGENTS.md', 'docs/design.md', 'docs/roadmap.md']
  expect(files).toEqual(expect.arrayContaining(['src/process.ts', 'src/runtime.ts', 'src/storage/tables.ts']))
  expect(budgetsPassed(budgets, new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')])))).toEqual([])
})

describe('the form of the workflows', () => {
  // The CI deals the files of `bun test` among jobs, and jobs of their own run the spikes and the tests on PostgreSQL.
  // A key the check does not read may make a job run nothing or ignore its failure, so the check refuses it.
  for (const file of ['ci.yml', 'nightly.yml'] as const) {
    test(`every job of ${file} runs its commands, every shard of a division among them, with no key the check does not read`, () => {
      expect(workflowRefused(workflowOfTheRepository(file), workflows[file])).toEqual([])
    })
  }

  test('the job of PostgreSQL runs every file of the tests that reaches the databases', () => {
    const root = join(import.meta.dir, '..')
    const texts = new Map(['src', 'spikes'].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts'))
        .map((file) => {
          const path = `${folder}/${file.replaceAll(sep, '/')}`
          return [path, readFileSync(join(root, path), 'utf8')] as const
        })
    ))
    const scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> })
      .scripts
    expect(texts.has('src/storage.test_databases.ts')).toBe(true)
    expect(postgresMissed(texts, scripts['test:postgres']!)).toEqual([])
  })

  test('every package of Effect is pinned at the version of effect, and every peer takes its patches', () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as Manifest
    expect(Object.keys(manifest.devDependencies ?? {})).toContain('@effect/sql-pg')
    // `./testing` alone imports the driver, so a user who writes no rehearsal installs none.
    expect(Object.keys(manifest.peerDependencies ?? {}).sort()).toEqual(['@effect/sql-sqlite-node', 'effect'])
    expect(manifest.peerDependenciesMeta).toEqual({ '@effect/sql-sqlite-node': { optional: true } })
    expect(effectPackagesApart(manifest)).toEqual([])
    // The README installs the range that the peers name. A command with no range would take the next minor of Effect.
    const installed = [...readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8').matchAll(/^npm install .*$/gm)]
      .flatMap(([command]) => command.split(' ').filter((word) => /^(effect|@effect\/)/.test(word)))
    expect(installed).toHaveLength(3)
    expect(installed.filter((word) => !word.endsWith(`@${manifest.peerDependencies!['effect']}`))).toEqual([])
  })

  // A newer version may hold what the lowest one lacks, so the job tries the package on the lowest ones it promises.
  test('the job of the package runs the lowest Node and the lowest Bun that package.json names, and the README names them', () => {
    const { engines } = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as {
      engines: Record<string, string>
    }
    const { jobs } = workflowOfTheRepository('ci.yml') as unknown as {
      jobs: Record<string, { steps: ReadonlyArray<{ with?: Record<string, unknown> }> }>
    }
    const given = Object.assign({}, ...jobs['package']!.steps.map((step) => step.with)) as Record<string, unknown>
    expect(given).toEqual({ 'node-version': engines['node']!.slice(2), 'bun-version': engines['bun']!.slice(2) })
    expect(Object.values(engines).every((range) => /^>=\d+\.\d+\.\d+$/.test(range))).toBe(true)
    const [bun, node] = [engines['bun']!, engines['node']!].map((range) => range.slice(2).replace(/\.0$/, ''))
    const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8')
    expect(readme.replace(/\s+/g, ' ')).toContain(`The library runs on Bun from ${bun} on, and on Node from ${node} on.`)
  })

  // The job `postgres` runs the sample of each sampled test, and the job `release` runs every case on PGlite alone.
  test('a job runs on a server of PostgreSQL every case of the files of test:postgres, as the release runs them on PGlite', () => {
    type Loose = Readonly<{ env?: Record<string, unknown>; steps?: ReadonlyArray<Readonly<{ run?: string; env?: Record<string, unknown> }>> }>
    const jobs = Object.values((workflowOfTheRepository('nightly.yml') as unknown as { jobs: Record<string, Loose> }).jobs)
    const everyCaseOnAServer = jobs.some((job) =>
      (job.steps ?? []).some((step) => {
        const env = { ...job.env, ...step.env }
        const all = env['SCHEDULES'] === 'all' || /SCHEDULES=all|test:release/.test(step.run ?? '')
        return all && 'POSTGRES_URL' in env && /test:postgres|test:release/.test(step.run ?? '')
      })
    )
    expect(everyCaseOnAServer).toBe(true)
  })

  // The launch rests on `sql/Migrator.ts` of Effect, which locks before it reads the history.
  test('the comparison of a move of Effect compares whole the source of Migrator, which the launch rests on', () => {
    const script = readFileSync(join(import.meta.dir, '..', 'scripts', 'compare-docs.ts'), 'utf8')
    expect(script.includes("'sql/Migrator.ts'")).toBe(true)
    // Nothing of `src/` rests on Cluster since the restart.
    expect(script.includes("'cluster/")).toBe(false)
  })

  // `bun test` runs no spike, so a job of its own runs them.
  test('the script the job of the spikes runs takes every spike, which bun test leaves out', () => {
    const root = join(import.meta.dir, '..')
    const scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> })
      .scripts
    expect(scripts['test:spikes']).toBe("bun test '--path-ignore-patterns=node_modules/**' ./spikes")
    expect(readFileSync(join(root, 'bunfig.toml'), 'utf8')).toContain('pathIgnorePatterns = ["spikes/**"]')
  })
})

describe('the check of the form', () => {
  test('a budget reached and a budget of no file are found, and one kept over the files it holds passes', () => {
    const budget = (part: string, under: number): Budget => ({ part, under, holds: (file) => file.startsWith(part) })
    const texts = new Map([['a/b.ts', '1\n2\n'], ['a/c.ts', '3\n'], ['d.md', '1\n']])
    expect(budgetsPassed([budget('a/', 4), budget('d.md', 2)], texts)).toEqual([])
    expect(budgetsPassed([budget('a/', 3), budget('d.md', 1), budget('e', 9)], texts))
      .toEqual(['a/: 3 lines, and not under 3', 'd.md: 1 lines, and not under 1', 'e: no file'])
  })

  test('a module of the platform is found through a module imported, and one named in a comment is not', () => {
    const files: Record<string, string> = {
      '/a.ts': [
        "import { b } from './b.ts'",
        "// import { createHash } from 'node:crypto'",
        "const text = \"from 'node:fs'\"",
        "export * from './c.ts'",
      ].join('\n'),
      '/b.ts': "import type * as Fs from 'node:fs'\nexport const b = Array.from('b')",
      '/c.ts': "const crypto = await import('crypto')\nimport 'bun:test'\nimport './a.ts'",
    }
    const resolve = (specifier: string) => (specifier.startsWith('./') ? specifier.slice(1) : specifier)
    expect(platformModulesReached('/a.ts', (file) => files[file]!, resolve)).toEqual([
      '/b.ts: node:fs',
      '/c.ts: crypto',
      '/c.ts: bun:test',
    ])
  })

  test('a name that an entry exports is found in each form, and a comment or a string gives none', () => {
    const text = "/** `launch` */\nexport { a, type B } from './a.ts'\nexport {\n  // c\n  d as e,\n} from './d.ts'\n"
    expect(exportsOf(text)).toEqual(['a', 'type B', 'e'])
    expect(exportsOf("export * from './a.ts'\nexport * as A from './a.ts'")).toEqual(["export * from './a.ts'", "export * as A from '      '"])
    expect(exportsOf("export type { A } from './a.ts'")).toEqual(["export type { A } from '      '"])
    expect(exportsOf('export const a = 1')).toEqual(['export const a = 1'])
  })
  test('a use of what Effect does not mark stable is found, a member of a stable module too, and a stable one passes', () => {
    const sources: Record<string, string> = {
      'effect/Kept': [
        '/**\n * @stability stable\n */\nimport * as Other from "./Other.ts"',
        '/**\n * @stability stable\n */\nexport const kept = 1',
        '/** With no tag of its own. */\nexport const untagged = 1',
        '/**\n * @stability unstable\n */\nexport const moving = 1',
        'export const mixed: {\n  /**\n   * @stability stable\n   */\n  (): void\n}',
        '/**\n * @stability stable\n */\nexport function twice(): void\n/**\n * @stability experimental\n */\nexport function twice(a: 1): void',
        'export {\n  /**\n   * @stability unstable\n   */\n  _await as await\n}',
      ].join('\n'),
      'effect/moving': '/**\n * @stability unstable\n */\n/**\n * @stability stable\n */\nexport const kept = 1',
    }
    const uses = (...lines: ReadonlyArray<string>) => unstableUses(lines.join('\n'), (specifier) => sources[specifier])
    const whole = "import * as Kept from 'effect/Kept'"
    expect(uses(whole, '// Kept.moving', "const a = [Kept.kept, Kept.untagged, x.Kept.moving, 'Kept.moving']")).toEqual([])
    expect(uses("import { kept, type untagged as other } from 'effect/Kept'", "import { b } from './b.ts'")).toEqual([])
    expect(uses("import type * as K from 'effect/Kept'", 'type A = K.moving | K', '  .twice | K.await | K.kept'))
      .toEqual(['effect/Kept.moving', 'effect/Kept.twice', 'effect/Kept.await'])
    expect(uses("import { kept, type moving as kept2 } from 'effect/Kept'")).toEqual(['effect/Kept.moving'])
    expect(uses("export { moving } from 'effect/Kept'")).toEqual(['effect/Kept.moving'])
    expect(uses(whole, 'Kept.mixed()', 'Kept.gone')).toEqual(['effect/Kept.mixed', 'effect/Kept.gone'])
    expect(uses(whole, 'const { kept } = Kept')).toEqual(['effect/Kept.*'])
    expect(uses(whole, 'f(...Kept.moving, { ...Kept })')).toEqual(['effect/Kept.moving', 'effect/Kept.*'])
    expect(uses(whole, "type A = import('effect/Kept').moving")).toEqual(['effect/Kept: not read'])
    expect(uses("export * as Kept from 'effect/Kept'")).toEqual(['effect/Kept: not read'])
    expect(uses("import { kept } from 'effect/moving'", "import { Kept } from 'effect'", "import 'effect/gone'"))
      .toEqual(['effect/moving', 'effect', 'effect/gone'])
  })

  test('an import of a group from outside it is found, and the entry, the folder and a folder with no entry pass', () => {
    const texts = new Map([
      ['loop.ts', "import { x } from './loop/step.ts'"],
      ['loop/step.ts', ["import { y } from './fiber.ts'", "import { z } from '../storage/tables.ts'"].join('\n')],
      ['loop/fiber.ts', "import { w } from '../loop.ts'"],
      ['storage.ts', "export { t } from './storage/tables.ts'"],
      ['storage/tables.ts', ''],
      ['cluster.ts', [
        "import { t } from './storage/tables.ts'",
        "// from './loop/fiber.ts'",
        "import { s } from './storage.ts'",
      ].join('\n')],
      ['fixtures/order.ts', ''],
      ['runtime.test.ts', "import { order } from './fixtures/order.ts'"],
    ])
    expect(groupsCrossed(texts)).toEqual(['loop/step.ts: ../storage/tables.ts', 'cluster.ts: ./storage/tables.ts'])
  })

  test('an import of a file of the tests by a module is found, and one by a file of the tests passes', () => {
    const texts = new Map([
      ['loop.ts', ["import { x } from './loop.test_shared.ts'", "// from './loop.test.ts'"].join('\n')],
      ['storage/tables.ts', "import { y } from '../storage.test.ts'"],
      ['loop.test.ts', "import { x } from './loop.test_shared.ts'"],
      ['loop.test_shared.ts', "import { z } from './storage.test_databases.ts'\nimport { w } from './loop.ts'"],
      ['testing.ts', "import { v } from './testing/scheduler.ts'"],
    ])
    expect(testsImported(texts)).toEqual(['loop.ts: ./loop.test_shared.ts', 'storage/tables.ts: ../storage.test.ts'])
  })

  test('a file only tests import whose role ends in _test or _spec is found, and one of another role passes', () => {
    expect(sharedFilesRun([
      'loop.test_shared.ts',
      'loop.test_spec.ts',
      'loop.test_a_test.ts',
      'loop.test_databases.ts',
      'loop.test.ts',
      'loop.spec.ts',
    ])).toEqual(['loop.test_spec.ts', 'loop.test_a_test.ts'])
  })

  // The patterns of `runByBunTest` are documented, and a test runs them by Bun as well, since the check of a file
  // only tests import holds only as long as they are Bun's.
  test('bun test runs the files that runByBunTest names, and no other', () => {
    const folder = mkdtempSync(join(tmpdir(), 'effect-tea-persistent-roles-'))
    try {
      const files = [
        'a.test.ts',
        'a.test_shared.ts',
        'a.test_databases.ts',
        'a.test_spec.ts',
        'a.test_test.ts',
        'a_test.ts',
        'a.spec.ts',
        'a_spec.ts',
        'a.ts',
      ]
      for (const file of files) {
        writeFileSync(join(folder, file), `import { test } from 'bun:test'\ntest('${file}', () => {})\n`)
      }
      const report = join(folder, 'report.xml')
      Bun.spawnSync(['bun', 'test', '--reporter=junit', `--reporter-outfile=${report}`], {
        cwd: folder,
        stdout: 'ignore',
        stderr: 'ignore',
      })
      const ran = [...readFileSync(report, 'utf8').matchAll(/<testsuite name="([^"]+\.ts)"/g)].map(([, file]) => file!)
      expect(ran.sort()).toEqual(files.filter(runByBunTest).sort())
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('a file of the tests that reaches the databases and that the run does not take is found', () => {
    const texts = new Map([
      ['src/storage.test_databases.ts', ''],
      ['src/a.test_shared.ts', "import { client } from './storage.test_databases.ts'"],
      ['src/a.test.ts', "import { x } from './a.test_shared.ts'"],
      ['src/b.test.ts', "// import { client } from './storage.test_databases.ts'"],
      ['src/loop/c.test.ts', "import { client } from '../storage.test_databases.ts'"],
      ['src/loop/d.test.ts', "import { x } from '../a.test_shared.ts'"],
      ['spikes/e.test.ts', "import { client } from '../src/storage.test_databases.ts'"],
    ])
    expect(postgresMissed(texts, "bun test '--path-ignore-patterns=node_modules/**' src/loop/ spikes/e.test.ts")).toEqual([
      'src/a.test.ts',
    ])
    expect(postgresMissed(texts, 'bun test ./src/a.test.ts src/loop/c.test.ts')).toEqual([
      'spikes/e.test.ts',
      'src/loop/d.test.ts',
    ])
    expect(postgresMissed(texts, 'bun test ./src/a src/loop spikes')).toEqual(['src/a.test.ts'])
    expect(postgresMissed(texts, 'bun test src/a src/loop ./spikes/e.test.ts')).toEqual(['src/a.test.ts'])
  })

  test('a package of Effect at a version other than effect’s is found, effect at a range, a dependency, and a peer at any range but a tilde', () => {
    const devDependencies = { 'effect': '4.1.3', '@effect/sql-pg': '4.1.3', '@electric-sql/pglite': '0.5.15' }
    expect(effectPackagesApart({ devDependencies })).toEqual([])
    expect(effectPackagesApart({ devDependencies, peerDependencies: { effect: '~4.1.3' } })).toEqual([])
    expect(effectPackagesApart({ devDependencies, peerDependencies: { 'effect': '^4.1.3', '@effect/sql-pg': '4.1.3' } }))
      .toEqual(['effect@^4.1.3', '@effect/sql-pg@4.1.3'])
    expect(effectPackagesApart({ devDependencies: { ...devDependencies, '@effect/sql-pg': '~4.1.3' } }))
      .toEqual(['@effect/sql-pg@~4.1.3'])
    expect(effectPackagesApart({ devDependencies: { ...devDependencies, '@effect/sql-pglite': '4.1.2' } }))
      .toEqual(['@effect/sql-pglite@4.1.2'])
    expect(effectPackagesApart({ devDependencies, dependencies: { '@effect/sql-pg': '4.1.3' } }))
      .toEqual(['@effect/sql-pg@4.1.3'])
    expect(effectPackagesApart({ devDependencies: { ...devDependencies, effect: '^4.1.3' } })).toEqual(['effect@^4.1.3'])
    expect(effectPackagesApart({})).toEqual(['effect@undefined'])
  })

  test('a job of a workflow that may run nothing, ignore its failure or leave a shard out is found', () => {
    const changedOf = (file: keyof typeof workflows) => (change: (workflow: any) => void) => {
      const workflow = structuredClone(workflowOfTheRepository(file)) as any
      change(workflow)
      return workflowRefused(workflow, workflows[file])
    }
    const changed = changedOf('ci.yml')
    expect(changed(() => {})).toEqual([])
    expect(changed((w) => w.jobs.test.if = 'false')).toEqual(['test: if'])
    expect(changed((w) => w.jobs.spikes['continue-on-error'] = true)).toEqual(['spikes: continue-on-error'])
    expect(changed((w) => w.jobs.test.strategy.matrix.exclude = [{ shard: 4 }])).toEqual(['test.strategy.matrix: exclude'])
    expect(changed((w) => w.jobs.postgres.steps.at(-1).if = 'false')).toEqual(['postgres.steps[3]: if'])
    expect(changed((w) => w.jobs.spikes.steps.at(-1)['continue-on-error'] = true)).toEqual(['spikes.steps[3]: continue-on-error'])
    expect(changed((w) => w.on.push = { branches: ['main'] })).toEqual(['on.push: filtered'])
    expect(changed((w) => delete w.on.pull_request)).toEqual(['on: push'])
    expect(changed((w) => w.jobs.test.strategy.matrix.shard = [1, 2, 3, 5])).toEqual(['test: shards [1,2,3,5]'])
    expect(changed((w) => w.jobs.test.steps.at(-1).run = 'bun test --shard=${{ matrix.shard }}/3'))
      .toEqual(['test: runs ["bun test --shard=${{ matrix.shard }}/3"]'])
    expect(changed((w) => w.jobs.spikes.steps.at(-1).run = 'bun run test:spikes || true'))
      .toEqual(['spikes: does not run bun run test:spikes'])
    expect(changed((w) => delete w.jobs.package)).toEqual(['package: missing', 'package: does not run bun run test:package'])
    expect(changed((w) => delete w.jobs.spikes)).toEqual(['spikes: missing', 'spikes: does not run bun run test:spikes'])
    expect(changed((w) => w.jobs.check.steps.push({ run: 'bun test' }))).toEqual(['check: runs bun test'])

    const nightly = changedOf('nightly.yml')
    expect(nightly(() => {})).toEqual([])
    expect(nightly((w) => delete w.on.schedule)).toEqual(['on: workflow_dispatch'])
    expect(nightly((w) => w.on.schedule = [])).toEqual(['on.schedule: no time'])
    expect(nightly((w) => w.jobs.release.strategy.matrix.include = [{ shard: 5 }]))
      .toEqual(['release.strategy.matrix: include'])
    expect(nightly((w) => delete w.jobs.audit)).toEqual(['audit: missing', 'audit: does not run bun audit'])
    expect(changed((w) => w.jobs.spikes.strategy = { matrix: { run: [] } })).toEqual(['spikes.strategy.matrix: run'])
    expect(nightly((w) => w.jobs['release-postgres'].steps.splice(-1, 0, { run: 'bun scripts/newest-effect.ts' })))
      .toEqual(['release-postgres: moves Effect'])
    // The pinned versions, installed again after the move, would run in place of the newest.
    expect(nightly((w) => w.jobs.newest.steps.splice(-1, 0, { run: 'bun install --frozen-lockfile' }))).toHaveLength(1)
    expect(nightly((w) => w.jobs.newest.steps.splice(3, 1))).toHaveLength(1)
    expect(nightly((w) => w.jobs.newest.strategy.matrix.run.pop())).toHaveLength(1)
  })

  test('a fork not marked as forking from a deploy’s context is found, in each of its forms', () => {
    const text = [
      'const a = Effect.forkIn(loop, scope, { uninterruptible: false })',
      'const b = loop.pipe(Effect.forkChild)',
      'import { forkScoped as f } from "effect/Effect"',
      'const c = FiberSet.run(set, loop)',
      'const d = Effect.runForkWith(services)(loop)',
      '// Forks from the launch: not the marker.',
      'const e = FiberMap.runtime(map)()',
    ].join('\n')
    expect(forksAmiss(text)).toEqual([
      '1: forkIn',
      '2: forkChild',
      '3: forkScoped',
      '4: FiberSet',
      '5: runForkWith',
      '7: FiberMap',
    ])
  })

  test('a fork marked as forking from a deploy’s context or a scenario’s, an import of a set, and a fork in a comment or a string pass', () => {
    const text = [
      "// Forks from the deploy's context: the deploy refuses a transaction.",
      'const a = Effect.flatMap(FiberSet.make(), (set) => FiberSet.runtime(set)())',
      "import * as FiberSet from 'effect/FiberSet'",
      "// Forks from the scenario's context: the world alone has its client.",
      'const c = Effect.forkChild(ran)',
      '// Effect.forkIn(loop, scope)',
      'const b = "Effect.forkIn(loop, scope)"',
    ].join('\n')
    expect(forksAmiss(text)).toEqual([])
  })

  test('a count lowered by an ensuring, or raised and lowered by two calls, is found', () => {
    const text = [
      'const a = Effect.andThen(Effect.sync(() => { readings += 1 }), Effect.ensuring(wait, Effect.sync(() => { readings -= 1 })))',
      'const b = Effect.acquireUseRelease(Effect.sync(() => { users++ }), use, () => Effect.void)',
      'const c = Effect.acquireUseRelease(Effect.void, use, () => Effect.sync(() => { users-- }))',
    ].join('\n')
    expect(countsSplit(text)).toEqual([
      '1: readings raised outside one acquireUseRelease',
      '1: readings lowered outside one acquireUseRelease',
      '2: users raised outside one acquireUseRelease',
      '3: users lowered outside one acquireUseRelease',
    ])
  })

  test('a statement that deletes is found with its table, whatever its case and its lines', () => {
    const text = [
      'yield* sql`DELETE FROM effecttea_entity_keys WHERE name = ${name}`',
      'yield* sql`delete from',
      '  effecttea_entities WHERE name = ${name}`',
      'yield* sql`TRUNCATE TABLE effecttea_entities`',
      'yield* sql`DELETE FROM ${sql(table)} AS kept WHERE name = ${name}`',
      'yield* sql`DROP TABLE IF EXISTS "effecttea_projections"`',
      '// A sweep deletes from the table of the replies.',
    ].join('\n')
    expect(deletions(text)).toEqual([
      '1: DELETE FROM effecttea_entity_keys',
      '2: DELETE FROM effecttea_entities',
      '4: TRUNCATE TABLE effecttea_entities',
      '5: DELETE FROM ${sql(table)}',
      '6: DROP TABLE IF EXISTS "effecttea_projections"',
    ])
  })

  test('a list spread into the arguments of a call is found, and a rest parameter and a list written there pass', () => {
    const text = [
      'found.push(...yield* page(clause, limit))',
      'const most = Math.max(',
      '  0,',
      '  ...rows.map(({ step }) => step),',
      ')',
      'const all = [...rows, ...more]; const one = f({ ...row })',
      'const passed = (first: A, ...rest: ReadonlyArray<B>): C => made(first, ...rest)',
      'const typed = { run: <A>(...args) => runner.run<A>(...args) }',
      'const known = create(id, ...[flags] as Flags)',
      '// found.push(...rows)',
      'left.splice(0, left.length, ...others)',
    ].join('\n')
    expect(listsSpread(text)).toEqual([
      '1: ...yield* page(clause, limit)',
      '4: ...rows.map(({ step }) => step)',
      '11: ...others',
    ])
  })

  test('a step of the machine and a write of a storage are found, and a read or a comment passes', () => {
    const text = [
      'const moved = Machine.step(program, machine, event)',
      '// Machine.start is the runtime\'s, and d.storage.writing too.',
      'yield* d().storage.writing(1, id, (to) => to.write(id, written, at))',
      'yield* d.storage.due(now)',
      "const said = 'Machine.start'",
    ].join('\n')
    expect(stepsOwn(text)).toEqual(['1: Machine.step', '3: storage.writing'])
  })

  test('a count paired by one acquireUseRelease, one that says why, and a name only raised pass', () => {
    const text = [
      'const a = Effect.acquireUseRelease(Effect.sync(() => { if (++readings === 1) open() }), use, () =>',
      '  Effect.sync(() => { if (--readings === 0) close() }))',
      '// Raised and lowered by two fibers: the offer raises it, the loop lowers it.',
      'loaded.pending += 1',
      '// Raised and lowered by two fibers: the loop lowers what the offer raised.',
      'loaded.pending -= 1',
      'const wait = ++loaded.waits',
      'const ratio = a / b / c; const page = text.replace(/a-- b/u, "x -= 1")',
    ].join('\n')
    expect(countsSplit(text)).toEqual([])
  })
})

/**
 * The table Who may act, and when, of `docs/design.md`, read against the tests. A cell says "no entry", or names
 * the files of the tests that reach it. A test says which cell it reaches in a line comment above it, as
 * `// Who may act: the waker, in a wait.`, where `at a step` stands for the first three moments. The check gives
 * each cell with no test marked for it in a file it names, and each mark that no cell names. A mark stands above a
 * test that runs, or above a loop whose first line declares one, and not above one skipped or expected to fail.
 */
const cellsAmiss = (design: string, tests: Readonly<Record<string, string>>): ReadonlyArray<string> => {
  const section = (design.split('\n### Who may act, and when\n')[1] ?? '').split(/\n##+ /u)[0] ?? ''
  const rows = section.split('\n').filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
  const [header = [], , ...actors] = rows
  const momentOf = (at: number) => at <= 3 ? 'at a step' : (header[at] ?? '').toLowerCase()
  const actorOf = (row: ReadonlyArray<string>) => (row[0] ?? '').replace(/^./, (letter) => letter.toLowerCase())
  const fileOf = (name: string) =>
    name === 'crossings'
      ? 'runtime.interruption.test.ts'
      : name === '`runtime`'
      ? 'runtime.test.ts'
      : `runtime.${name.slice(1, -1)}.test.ts`
  const amiss: Array<string> = actors.length === 0 ? ['the table has no row'] : []
  const named = new Set<string>()
  for (const row of actors) {
    if (row.length !== header.length) amiss.push(`${actorOf(row)}: ${row.length - 1} cells for ${header.length - 1} moments`)
    for (const [at, cell] of row.entries()) {
      if (at === 0 || cell === 'no entry') continue
      if (cell === '') amiss.push(`${actorOf(row)}, ${momentOf(at)}: the cell is empty`)
      for (const name of cell === '' ? [] : cell.split(', ')) {
        const mark = `// Who may act: ${actorOf(row)}, ${momentOf(at)}.`
        named.add(`${fileOf(name)}: ${mark}`)
        if (!(tests[fileOf(name)] ?? '').split('\n').some((line) => line.trim() === mark)) {
          amiss.push(`${actorOf(row)}, ${momentOf(at)}: no test of ${fileOf(name)} is marked for it`)
        }
      }
    }
  }
  for (const [file, text] of Object.entries(tests)) {
    const lines = text.split('\n')
    for (const [at, line] of lines.entries()) {
      if (!line.trim().startsWith('// Who may act: ')) continue
      if (!named.has(`${file}: ${line.trim()}`)) amiss.push(`${file}:${at + 1}: no cell names the file for this mark`)
      const below = lines.slice(at + 1).filter((after) => !after.trim().startsWith('//'))
      const declared = /^\s*for \(const /u.test(below[0] ?? '') ? below[1] ?? '' : below[0] ?? ''
      if (!/^\s*(test|onServer)\(/u.test(declared)) amiss.push(`${file}:${at + 1}: the mark stands above no test`)
    }
  }
  return [...new Set(amiss)]
}

describe('the table of who may act, and when', () => {
  const design = readFileSync(join(import.meta.dir, '../docs/design.md'), 'utf8')
  const tests = Object.fromEntries(
    readdirSync(import.meta.dir).filter((file) => file.endsWith('.test.ts'))
      .map((file) => [file, readFileSync(join(import.meta.dir, file), 'utf8')]),
  )

  test('every cell names files of tests that hold a test marked for it, or says no entry, and every mark has its cell', () => {
    expect(cellsAmiss(design, tests)).toEqual([])
    // The test that the crossings rest on, which the table's legend names.
    const reaches = 'a crossing reaches a step before its lock, in its transaction, and after its commit before the process acts'
    expect(design.replace(/\s+/g, ' ')).toContain(`"${reaches}"`)
    expect(tests['runtime.interruption.test.ts']).toContain(`test('${reaches}'`)
  })

  test('a cell with no test marked, an empty cell, a mark with no cell and a mark above no test are found', () => {
    const table = (cell: string) =>
      `\n### Who may act, and when\n\n|  | Before the lock | In the transaction | After the commit | In a wait |\n` +
      `| - | - | - | - | - |\n| The waker | crossings | crossings | crossings | ${cell} |\n\n## After\n\n| a | b |\n`
    const crossing = `// Who may act: the waker, at a step.\nfor (const name of names) {\n  test(name, () => {})\n}\n`
    const waiting = `// Who may act: the waker, in a wait.\n// It waits.\ntest('b', () => {})\n`
    const marked = { 'runtime.interruption.test.ts': crossing, 'runtime.read.test.ts': waiting }
    expect(cellsAmiss(table('`read`'), marked)).toEqual([])
    expect(cellsAmiss(table('no entry'), { 'runtime.interruption.test.ts': crossing })).toEqual([])
    expect(cellsAmiss(table('`read`'), { 'runtime.interruption.test.ts': crossing }))
      .toEqual(['the waker, in a wait: no test of runtime.read.test.ts is marked for it'])
    expect(cellsAmiss(table(''), { 'runtime.interruption.test.ts': crossing }))
      .toEqual(['the waker, in a wait: the cell is empty'])
    expect(cellsAmiss(table('no entry'), marked))
      .toEqual(['runtime.read.test.ts:1: no cell names the file for this mark'])
    for (const below of ['const c = 1', "test.failing('b', () => {})", "test.skip('b', () => {})", 'for (const c of d) {\n  e(c)']) {
      expect(cellsAmiss(table('`read`'), { ...marked, 'runtime.read.test.ts': `${waiting.split('\n')[0]}\n${below}\n` }))
        .toEqual(['runtime.read.test.ts:1: the mark stands above no test'])
    }
    expect(cellsAmiss('no table', {})).toEqual(['the table has no row'])
  })
})

describe('the changelog', () => {
  const root = join(import.meta.dir, '..')
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    version: string
    scripts: Readonly<Record<string, string>>
  }
  const section = (heading: string, parts = '') => `## ${heading}\n\nA release.\n\n**Tables:** it migrates none.\n${parts}\n`
  const old = section('0.1.0 (2026-12-31)')

  test('has a section of each release, in the form that CONTRIBUTING.md gives', () => {
    const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
    expect(changelogAmiss(changelog)).toEqual([])
    expect(/^## (\S+) /m.exec(changelog)?.[1]).toBe(manifest.version)
  })

  test('npm checks the section of a release before it publishes', () => {
    expect(manifest.scripts['prepublishOnly']).toBe('bun scripts/release-notes.ts')
  })

  test('a heading of another form is found', () => {
    expect(changelogAmiss(section('0.2.0 (not published yet)') + old)).toEqual([])
    for (const heading of ['0.2.0', '0.2 (2027-01-02)', '0.2.0 (2027-13-45)', '0.2.0 (2027-02-30)', '0.2.0 (soon)']) {
      expect(changelogAmiss(section(heading) + old)).toEqual([`${heading}: no version with its day`])
    }
    expect(changelogAmiss(section('0.2.0 (2027-01-02)') + section('0.1.0 (not published yet)')))
      .toEqual(['0.1.0 (not published yet): no version with its day'])
    expect(changelogAmiss(old + old)).toEqual(['two sections of one version'])
    expect(changelogAmiss('# Changelog\n')).toEqual(['no section'])
  })

  test('a section with no summary, no line on the tables, or parts of other names or in another order is found', () => {
    const heading = '0.1.0 (2026-12-31)'
    const begin = `${heading}: does not begin with a summary and the line on the tables alone`
    for (const text of ['**Tables:** none.\n', 'A release.\n', 'A release.\n\n**Tables:** none.\n\n- One\n']) {
      expect(changelogAmiss(`## ${heading}\n\n${text}`)).toEqual([begin])
    }
    for (const named of [['Changed'], ['Fixed', 'New'], ['New', 'New']]) {
      expect(changelogAmiss(section(heading, named.map((part) => `\n### ${part}\n\n- One\n`).join(''))))
        .toEqual([`${heading}: the parts ${named.join(', ')}`])
    }
  })

  test('Markdown that the notes would not hold as it is written is found', () => {
    const lines = [
      '~~~', '| a | b |', '|---|---|', '> one', '+ one', '* one', '1. one', '1) one', '#### One', '---',
      '[a]: docs/a.md',
    ]
    for (const line of lines) {
      expect(changelogAmiss(section('0.1.0 (2026-12-31)', `\n### New\n\n- One\n  ${line}\n`)))
        .toEqual([`0.1.0 (2026-12-31): the notes cannot hold "${line}"`])
    }
    for (const within of ['[a](docs/a.md "title")', '[a](docs/a.md\n  "title")', '![a](a.png)', '``a`b``', 'a ` b', '```ts']) {
      expect(changelogAmiss(section('0.1.0 (2026-12-31)', `\n### New\n\n- One\n  ${within}\n`)))
        .toEqual([`0.1.0 (2026-12-31): the notes cannot hold "- One ${within.replace('\n ', '')}"`])
    }
    expect(changelogAmiss(section('0.1.0 (2026-12-31)', '\n### New\n- One\n')))
      .toEqual(['0.1.0 (2026-12-31): no empty line after "### New"'])
    // A heading within a block of code ends its section, and the line that opens the block is found.
    expect(changelogAmiss(section('0.1.0 (2026-12-31)', '\n### New\n\n```sh\n## a comment\n```\n')))
      .toContain('0.1.0 (2026-12-31): the notes cannot hold "```sh"')
  })

  test('gives the notes of a release, a line for each item and its links at the tag, and none before its day', () => {
    const text = section('0.3.0 (not published yet)') + section(
      '0.2.0 (2027-01-02)',
      '\n### New\n\n- **One**\n  [page](docs/a.md#b).\n  - Within\n    **it**.\n\n  A paragraph\n  of One.\n' +
        '- Two, [there](https://effect.website/), by `handlers[name](event, more)`.\n',
    ) + old
    expect(changelogAmiss(text)).toEqual([])
    expect(releaseNotes(text, '0.2.0')).toBe(
      'A release.\n\n**Tables:** it migrates none.\n\n### New\n\n' +
        '- **One** [page](https://github.com/fgaudo/effect-tea-persistent/blob/v0.2.0/docs/a.md#b).\n  - Within **it**.\n\n' +
        '  A paragraph of One.\n- Two, [there](https://effect.website/), by `handlers[name](event, more)`.',
    )
    expect(() => releaseNotes(text, '0.3.0')).toThrow('gives 0.3.0 no day')
    expect(() => releaseNotes(text, '0.2')).toThrow('has no section of 0.2')
    expect(() => releaseNotes(text + old, '0.2.0')).toThrow('two sections of one version')
  })
})
