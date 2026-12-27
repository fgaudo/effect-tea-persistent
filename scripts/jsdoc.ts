/**
 * Reads what a source of Effect says of a declaration in its JSDoc comments, and how stable Effect marks it. The
 * comparison of two releases, `compare-docs.ts`, and the check of what `src/` uses, `src/form.test.ts`, read it here.
 */
const declared =
  /^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:const|let|function\*?|class|interface|type|namespace)\s+([A-Za-z_$][\w$]*)/
const member = /^(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*[:<(]/
/** An export under another name, `_await as await`, whose comment is the exported name's. */
const renamed = /^[A-Za-z_$][\w$]*\s+as\s+([A-Za-z_$][\w$]*)/

/** Every JSDoc comment of the declarations named `name` in `text`, each as its lines without the comment's marks. */
export const docsOf = (source: string, name: string): ReadonlyArray<ReadonlyArray<string>> => {
  const text = source.replaceAll('\r\n', '\n')
  const docs: Array<ReadonlyArray<string>> = []
  for (const match of text.matchAll(/\/\*\*([\s\S]*?)\*\//g)) {
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 200).trimStart()
    const found = declared.exec(after) ?? renamed.exec(after) ?? member.exec(after)
    if (found?.[1] !== name) continue
    docs.push(match[1]!.split('\n').map((line) => line.replace(/^\s*\* ?/, '').trimEnd()).filter((line, i, all) =>
      line !== '' || (i > 0 && i < all.length - 1)
    ))
  }
  return docs
}

const stabilityTag = /^@stability\s+(\w+)/

/** The `@stability` of a declaration: the tag of its own comments, else the one of its module's first comment. */
export const stabilityOf = (source: string, docs: ReadonlyArray<string>): string | undefined => {
  for (const line of docs) {
    const found = stabilityTag.exec(line)
    if (found !== null) return found[1]
  }
  const header = /\/\*\*([\s\S]*?)\*\//.exec(source.replaceAll('\r\n', '\n'))?.[1] ?? ''
  for (const line of header.split('\n')) {
    const found = stabilityTag.exec(line.replace(/^\s*\* ?/, ''))
    if (found !== null) return found[1]
  }
  return undefined
}
