/**
 * Prints the section of a release in `CHANGELOG.md`, as the notes of that release on GitHub.
 *
 *     bun scripts/release-notes.ts 0.2.0
 *
 * With no version it takes the one of `package.json`. It fails where the changelog is not in the form that
 * `CONTRIBUTING.md` gives, has no section of that version, or says that the version is not published yet. npm runs it
 * before it publishes, so no archive holds such a changelog.
 */
import { join, resolve } from 'node:path'

const repository = 'https://github.com/fgaudo/effect-tea-persistent'
const parts = ['Before you update', 'New', 'Fixed']

/** The sections of a changelog, each with its heading, the version and the day that the heading gives, and its text. */
const sectionsOf = (changelog: string) =>
  changelog.split(/^## /m).slice(1).map((section) => {
    const [heading = '', ...lines] = section.split('\n')
    const [, version, day] = /^(\d+\.\d+\.\d+) \((.+)\)$/.exec(heading) ?? []
    return { heading, version, day, text: lines.join('\n').trim() }
  })

/** Whether `day` is a day of the calendar, which `Date` else moves to the next month or refuses. */
const isDay = (day: string) => {
  const date = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day
}

// What a line may not begin with. The notes join the lines of a paragraph, which would break each of these.
const refused = /^(?:~~~|[|>#]|[+*] |\d+[.)] |-{3}|\[[^\]]+\]:)/

// GitHub may show the end of a line as a break, so a paragraph or an item is put on one line.
const joined = (text: string) => text.replace(/(?<=\S)\n *(?! |\n|- |#)/g, ' ')

// What a paragraph may not hold beside its code: a backtick that pairs with none, an image, and a link with a title.
const amissWithin = /`|!\[|\]\([^)]*\s/

/** What a changelog lacks of the form that `CONTRIBUTING.md` gives. Only the newest release may have no day yet. */
export const changelogAmiss = (changelog: string): ReadonlyArray<string> => {
  const sections = sectionsOf(changelog)
  const versions = sections.flatMap(({ version }) => version ?? [])
  return [
    ...(sections.length === 0 ? ['no section'] : []),
    ...(new Set(versions).size === versions.length ? [] : ['two sections of one version']),
    ...sections.flatMap(({ heading, day = '', text }, at) => {
      const [begin = '', ...rest] = text.split(/^### /m)
      const named = rest.map((part) => part.split('\n')[0] ?? '')
      const lines = text.split('\n')
      return [
        ...(isDay(day) || (at === 0 && day === 'not published yet') ? [] : ['no version with its day']),
        ...(/^(?!\*\*Tables:|- ).+(?:\n.+)*\n\n\*\*Tables:\*\* .+(?:\n(?!- ).+)*$/.test(begin.trim())
          ? []
          : ['does not begin with a summary and the line on the tables alone']),
        ...(named.join() === parts.filter((part) => named.includes(part)).join()
          ? []
          : [`the parts ${named.join(', ')}`]),
        ...lines.flatMap((line, number) => {
          const shown = line.trim()
          if (line.startsWith('### ')) return lines[number + 1] === '' ? [] : [`no empty line after "${shown}"`]
          return refused.test(shown) ? [`the notes cannot hold "${shown}"`] : []
        }),
        ...joined(text).split('\n')
          .filter((line) => line.includes('``') || amissWithin.test(line.replace(/`[^`]*`/g, '')))
          .map((line) => `the notes cannot hold "${line.trim()}"`),
      ].map((what) => `${heading}: ${what}`)
    }),
  ]
}

/** The notes of `version`, out of the text of the changelog. */
export const releaseNotes = (changelog: string, version: string): string => {
  const amiss = changelogAmiss(changelog)
  if (amiss.length > 0) throw new Error(`CHANGELOG.md is not in its form:\n${amiss.join('\n')}`)
  const section = sectionsOf(changelog).find((one) => one.version === version)
  if (section === undefined) throw new Error(`CHANGELOG.md has no section of ${version}`)
  if (!isDay(section.day ?? '')) throw new Error(`CHANGELOG.md gives ${version} no day`)
  return joined(section.text)
    // The notes are read outside the repository, so each link names the file as the tag of the release holds it. Code
    // may look like a link, and stays as it is.
    .replace(/`[^`]*`|\]\(([^)\s]+)\)/g, (all, link?: string) =>
      link === undefined ? all : `](${new URL(link, `${repository}/blob/v${version}/CHANGELOG.md`)})`)
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..')
  const { version } = await Bun.file(join(root, 'package.json')).json() as { version: string }
  console.log(releaseNotes(await Bun.file(join(root, 'CHANGELOG.md')).text(), process.argv[2] ?? version))
}
